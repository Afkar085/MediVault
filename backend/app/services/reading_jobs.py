"""Starting the reading of a document, wherever the server runs.

On a server that stays up (Render, a laptop) reading is a background task: the
upload returns and the work carries on. On Vercel a function may be frozen the
moment its response is sent, so a background task can simply stop half way.
There, reading has to happen inside a request of its own.

So an upload that cannot use a background task answers with a "read_token", and
the app sends it straight back to POST /read, which does the reading while that
request is open. The token is signed and says exactly what to read, so nothing
in it can be changed, and it works once: starting the job moves the record's
updated_at on, and the token is only good for the value it was made with.

If the app is closed before it can ask, the record is declared failed after ten
minutes like any other stuck one, and "Read it again" is there.
"""
import os
from datetime import datetime, timedelta, timezone

from jose import JWTError, jwt

from app.config import settings
from app.database import supabase
from app.logger import logger
from app.services.record_pipeline import now, process_added_pages, process_ocr

TOKEN_MINUTES = 10
_PURPOSE = "read"
_JOBS = {
    "new": process_ocr,
    # The person said the pages are all one document.
    "one": lambda *job: process_ocr(*job, together=True),
    "pages": process_added_pages,
}


def reads_inside_requests() -> bool:
    """Vercel sets VERCEL=1 on every deployment."""
    return bool(os.environ.get("VERCEL"))


def start(background_tasks, kind: str, user_id: str, record_id: str, paths: list, content_types: list, stamp: str):
    """Start reading. Returns None, or the token the app must send to POST /read.

    `stamp` is the updated_at the record was just given.
    """
    if not reads_inside_requests():
        background_tasks.add_task(_JOBS[kind], record_id, [{"file_path": p} for p in paths], content_types)
        return None
    return jwt.encode({
        "purpose": _PURPOSE, "kind": kind, "user": user_id, "record": record_id,
        "paths": paths, "types": content_types, "stamp": stamp,
        "exp": datetime.now(timezone.utc) + timedelta(minutes=TOKEN_MINUTES),
    }, settings.JWT_SECRET, algorithm="HS256")


def run(token: str, user_id: str) -> bool:
    """Do the job a token describes. False if it is not valid, or already started."""
    try:
        job = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
    except JWTError:
        return False
    if job.get("purpose") != _PURPOSE or job.get("user") != user_id or job.get("kind") not in _JOBS:
        return False
    # One conditional write decides who does it: a second request with the same
    # token finds updated_at has moved and changes nothing.
    claimed = (
        supabase.table("records").update({"updated_at": now()})
        .eq("id", job["record"]).eq("status", "processing").eq("updated_at", job["stamp"])
        .execute().data
    )
    if not claimed:
        logger.info("Reading of record %s was already started", job["record"])
        return False
    _JOBS[job["kind"]](job["record"], [{"file_path": p} for p in job["paths"]], job["types"])
    return True
