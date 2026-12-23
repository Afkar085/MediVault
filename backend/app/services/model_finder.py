"""Finding a model that still exists.

Groq retires models with a few weeks' notice, and each time it did, reading
stopped until someone changed the code: three times so far, and the backup
model in the code had itself been retired without anyone noticing. So when
every model we know of is gone, ask Groq what it offers now and try those.
"""
import threading
import time

from app.logger import logger

_TTL = 600
_lock = threading.Lock()
_seen = {"at": 0.0, "ids": []}

# Never a document reader: speech, moderation, and Groq's own agent systems.
_NOT_READERS = ("whisper", "guard", "safeguard", "tts", "orpheus", "compound", "allam")


def available(client) -> list:
    """Ids of the active models, newest first. [] if the list cannot be read."""
    with _lock:
        if _seen["ids"] and time.monotonic() - _seen["at"] < _TTL:
            return list(_seen["ids"])
    try:
        models = [m for m in client.models.list().data if getattr(m, "active", True)]
        ids = [m.id for m in sorted(models, key=lambda m: getattr(m, "created", 0) or 0, reverse=True)]
    except Exception as e:
        logger.warning("Could not list models: %s", type(e).__name__)
        return []
    with _lock:
        _seen.update(at=time.monotonic(), ids=ids)
    return list(ids)


def replacements(client, tried, family: str = "") -> list:
    """Models worth trying when all of `tried` are gone: the same maker's
    first, since a successor usually keeps the name."""
    ids = [i for i in available(client) if i not in tried and not any(w in i.lower() for w in _NOT_READERS)]
    maker = family.split("/")[0].lower()
    return sorted(ids, key=lambda i: not (maker and i.lower().startswith(maker + "/")))


# ── text models ─────────────────────────────────────────────────────────────

FALLBACK_TEXT_MODELS = ("openai/gpt-oss-120b", "openai/gpt-oss-20b")
MAX_REPLACEMENTS = 4
_working_text_model = None


def _is_gone(error: Exception) -> bool:
    """That model does not exist any more. Narrower than for reading images: a
    400 here can simply be a request this model did not like."""
    if getattr(error, "status_code", None) in (401, 403, 429):
        return False
    message = str(error).lower()
    return getattr(error, "status_code", None) == 404 or any(
        w in message for w in ("model_not_found", "decommissioned", "does not exist", "has been removed"))


def ask_text_model(client, **kwargs):
    """chat.completions.create on the configured text model, or on one that
    still exists if it has been retired. Any other error is raised as it is."""
    global _working_text_model
    from app.config import settings

    first = _working_text_model or settings.GROQ_TEXT_MODEL
    known = list(dict.fromkeys([first, settings.GROQ_TEXT_MODEL, *FALLBACK_TEXT_MODELS]))
    tried, last = [], None
    for find in (lambda: known, lambda: replacements(client, tried, settings.GROQ_TEXT_MODEL)[:MAX_REPLACEMENTS]):
        for model in find():
            tried.append(model)
            try:
                response = client.chat.completions.create(model=model, **kwargs)
            except Exception as e:
                last = e
                if len(tried) == 1 and not _is_gone(e):
                    raise
                logger.warning("Text model %s is unavailable: %s", model, str(e)[:200])
                continue
            if model != settings.GROQ_TEXT_MODEL and model != _working_text_model:
                logger.error("Using %s: the configured text model is retired. Set GROQ_TEXT_MODEL to it.", model)
            _working_text_model = model
            return response
    raise last
