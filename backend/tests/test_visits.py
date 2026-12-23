"""A visit is a real thing: documents point at it and keep their own dates."""
import io
from types import SimpleNamespace

import pytest

from app.services import model_finder, ocr, record_assembly, visits
from test_record_lifecycle import env  # noqa: F401


def _send(env, name, **data):  # noqa: F811
    r = env.client.post(f"/api/v1/upload/{env.asha}", headers=env.auth, data=data,
                        files=[("files", (name, io.BytesIO(env.docs[name]), "image/png"))])
    assert r.status_code == 200, r.text
    return _get(env, r.json()["record_id"])


def _get(env, record_id):  # noqa: F811
    return env.client.get(f"/api/v1/profiles/{env.asha}/records/{record_id}", headers=env.auth).json()


def _put(env, record_id, tail="", auth=None, **body):  # noqa: F811
    return env.client.put(f"/api/v1/profiles/{env.asha}/records/{record_id}{tail}", headers=auth or env.auth, json=body)


@pytest.mark.parametrize("name, key", [
    ("DR. SHREYA", "shreya"), ("Dr Anil  Shetty (ENT)", "anil shetty"), ("shreya", "shreya"),
    (None, ""), ("null", ""), ("Dr.", ""),
])
def test_names_are_compared_the_way_the_app_does(name, key):
    assert visits.doctor_key(name) == key


def test_a_pharmacy_bill_added_to_a_visit_keeps_its_own_date(env):  # noqa: F811
    """The case this is all for: prescription today, bill tomorrow, no doctor on it."""
    rx = _send(env, "rx_readable.png")
    assert rx["visit"]["doctor_name"] == "Dr. Meera Rao" and rx["visit"]["visit_date"] == "2026-09-20"
    env.db.table("records").update({"document_date": "2026-09-20"}).eq("id", rx["id"]).execute()
    bill = _send(env, "bill_readable.png", visit_id=rx["visit_id"])
    assert bill["visit_id"] == rx["visit_id"]
    assert bill["doctor_name"] is None and bill["document_category"] == "bill"
    _put(env, bill["id"], document_date="2026-09-21")
    after = _get(env, bill["id"])
    assert (after["document_date"], after["visit"]["visit_date"]) == ("2026-09-21", "2026-09-20")


def test_a_document_with_no_doctor_is_not_guessed_into_a_visit(env):  # noqa: F811
    _send(env, "rx_readable.png")
    assert _send(env, "bill_readable.png")["visit"] is None


def test_the_same_doctor_within_three_days_is_one_visit_and_later_is_another(env):  # noqa: F811
    first = visits.find_or_create(env.asha, "Dr. Rao", "2026-09-20")
    assert visits.find_or_create(env.asha, "DR RAO", "2026-09-23") == first
    later = visits.find_or_create(env.asha, "Dr. Rao", "2026-09-27")
    assert later != first
    assert visits.find_or_create(env.asha, "Dr. Rao", "2026-09-25") == later  # the nearer one
    assert visits.find_or_create(env.ravi, "Dr. Rao", "2026-09-20") not in (first, later)


def test_a_document_can_be_moved_and_taken_out(env):  # noqa: F811
    rx, bill = _send(env, "rx_readable.png"), _send(env, "bill_readable.png")
    moved = _put(env, bill["id"], "/visit", visit_id=rx["visit_id"]).json()
    assert moved["visit"]["id"] == rx["visit_id"] and moved["document_date"] == bill["document_date"]
    assert _put(env, bill["id"], "/visit", visit_id=None).json()["visit"] is None
    assert len(env.db.tables["visits"]) == 1


def test_a_visit_disappears_with_its_last_document(env):  # noqa: F811
    rx = _send(env, "rx_readable.png")
    env.client.delete(f"/api/v1/profiles/{env.asha}/records/{rx['id']}", headers=env.auth)
    assert env.db.tables["visits"] == []


def test_only_your_own_visits_can_be_used(env):  # noqa: F811
    theirs = visits.find_or_create(env.stranger, "Dr. X", "2026-09-20")
    sibling = visits.find_or_create(env.ravi, "Dr. X", "2026-09-20")
    rx = _send(env, "rx_readable.png")
    for other in (theirs, sibling):
        assert _put(env, rx["id"], "/visit", visit_id=other).status_code == 404
        r = env.client.post(f"/api/v1/upload/{env.asha}", headers=env.auth, data={"visit_id": other},
                            files=[("files", ("b.png", io.BytesIO(env.docs["bill_readable.png"]), "image/png"))])
        assert r.status_code == 404
    assert _put(env, rx["id"], "/visit", auth=env.other_auth, visit_id=theirs).status_code == 404


def test_correcting_the_doctor_corrects_the_visit(env):  # noqa: F811
    rx = _send(env, "rx_readable.png")
    bill = _send(env, "bill_readable.png", visit_id=rx["visit_id"])
    after = _put(env, rx["id"], doctor_name="Dr. Mira Rao").json()
    assert after["visit"]["doctor_name"] == "Dr. Mira Rao"
    assert _get(env, bill["id"])["visit_id"] == after["visit_id"]


def test_a_document_read_under_the_wrong_doctor_leaves_the_others_where_they_are(env):  # noqa: F811
    a, b = _send(env, "rx_readable.png"), _send(env, "rx_second_page.png")
    assert a["visit_id"] == b["visit_id"]
    b = _put(env, b["id"], doctor_name="Dr. Someone Else").json()
    assert b["visit_id"] != a["visit_id"]
    assert _get(env, a["id"])["visit"]["doctor_name"] == "Dr. Meera Rao"


def test_correcting_a_name_to_one_that_exists_joins_that_visit(env):  # noqa: F811
    a = _send(env, "rx_readable.png")
    other = visits.find_or_create(env.asha, "Dr. Real Name", "2026-09-20")
    after = _put(env, a["id"], doctor_name="Dr. Real Name").json()
    assert after["visit_id"] == other and len(env.db.tables["visits"]) == 1


def test_adding_a_missing_doctor_files_the_document(env):  # noqa: F811
    lab = _send(env, "lab_readable.png")
    assert lab["visit"] is None
    assert _put(env, lab["id"], doctor_name="Dr. New").json()["visit"]["doctor_name"] == "Dr. New"


def test_a_visit_problem_never_stops_a_document_being_saved(env, monkeypatch):  # noqa: F811
    def broken(*_a, **_k):
        raise RuntimeError("db")
    monkeypatch.setattr(visits, "find_or_create", broken)
    rx = _send(env, "rx_readable.png")
    assert rx["status"] == "done" and rx["visit"] is None


def test_everything_works_before_the_migration_is_run(env, monkeypatch):  # noqa: F811
    monkeypatch.setattr(record_assembly, "_visit_column", False)
    rx = _send(env, "rx_readable.png")
    assert rx["status"] == "done" and "visit" not in rx
    assert _put(env, rx["id"], "/visit", visit_id=None).status_code == 409


# ── a retired model ─────────────────────────────────────────────────────────

class _Gone(Exception):
    status_code = 404


def _groq(works, offered, calls):
    def create(model=None, **_k):
        calls.append(model)
        if model not in works:
            raise _Gone("model_not_found")
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="Dr Rao"))])
    models = SimpleNamespace(list=lambda: SimpleNamespace(
        data=[SimpleNamespace(id=i, created=n) for n, i in enumerate(offered)]))
    return SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)), models=models)


@pytest.fixture
def forget(monkeypatch):
    monkeypatch.setattr(ocr, "_working_model", None)
    monkeypatch.setattr(model_finder, "_working_text_model", None)
    monkeypatch.setattr(model_finder, "_seen", {"at": 0.0, "ids": []})


def test_when_every_known_reader_is_retired_a_new_one_is_found_and_kept(forget, monkeypatch):
    calls = []
    offered = ["whisper-large", "other/text", "qwen/qwen4-30b"]
    monkeypatch.setattr(ocr, "client", _groq({"qwen/qwen4-30b"}, offered, calls))
    assert ocr.extract_text_from_bytes(b"\xff\xd8\xffx", "image/jpeg") == "Dr Rao"
    assert calls[-1] == "qwen/qwen4-30b" and "whisper-large" not in calls and "other/text" not in calls
    before = len(calls)
    ocr.extract_text_from_bytes(b"\xff\xd8\xffx", "image/jpeg")
    assert calls[before:] == ["qwen/qwen4-30b"]


def test_a_retired_text_model_is_replaced_too(forget):
    calls = []
    client = _groq({"openai/gpt-oss-200b"}, ["openai/gpt-oss-200b", "meta/guard"], calls)
    assert model_finder.ask_text_model(client, messages=[]).choices
    assert calls[-1] == "openai/gpt-oss-200b" and "meta/guard" not in calls


def test_a_rate_limit_is_not_mistaken_for_a_retirement(forget):
    class Limited(Exception):
        status_code = 429
    calls = []

    def create(model=None, **_k):
        calls.append(model)
        raise Limited("rate limit")
    client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
    with pytest.raises(Limited):
        model_finder.ask_text_model(client, messages=[])
    assert len(calls) == 1


def test_the_weekly_check_fails_when_a_model_is_gone(forget, monkeypatch):
    from fastapi.testclient import TestClient

    from app.config import settings
    from app.main import app
    both = [settings.GROQ_VISION_MODEL, settings.GROQ_TEXT_MODEL]
    monkeypatch.setattr(ocr, "client", _groq(set(), both, []))
    assert TestClient(app).get("/health/reader").status_code == 200
    monkeypatch.setattr(model_finder, "_seen", {"at": 0.0, "ids": []})
    monkeypatch.setattr(ocr, "client", _groq(set(), both[:1], []))
    r = TestClient(app).get("/health/reader")
    assert (r.status_code, r.json()["models"]) == (503, both[1:])
