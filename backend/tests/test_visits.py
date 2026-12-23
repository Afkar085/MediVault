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


# ── filing by itself ─────────────────────────────────────────────────────────

def _all(env):  # noqa: F811
    return env.client.get(f"/api/v1/profiles/{env.asha}/records", headers=env.auth).json()


def _send_many(env, *names, **data):  # noqa: F811
    r = env.client.post(f"/api/v1/upload/{env.asha}", headers=env.auth, data=data,
                        files=[("files", (n, io.BytesIO(env.docs[n]), "image/png")) for n in names])
    assert r.status_code == 200, r.text
    return _all(env)


def test_a_shop_bill_finds_its_prescription_by_the_medicines(env):  # noqa: F811
    """Bought somewhere else, twelve days later, no doctor's name on it."""
    rx = _send(env, "rx_readable.png")
    bill = _send(env, "bill_medicines.png")
    assert bill["visit_id"] == rx["visit_id"] and bill["document_date"] == "2026-10-02"
    assert (bill["bill_number"], bill["bill_category"], bill["bill_amount"]) == ("SM-2291", "Pharmacy", 212.5)
    assert bill["doctor_name"] is None


@pytest.mark.parametrize("name, word", [
    ("TAB. AZEE 500MG", "azee"), ("Azee 500", "azee"), ("Syp Crocin DS", "crocin"), ("500 mg", "mg"), ("", ""), (None, ""),
])
def test_the_brand_is_what_identifies_a_medicine(name, word):
    assert visits.brand(name) == word


def test_a_bill_for_other_medicines_is_not_guessed(env):  # noqa: F811
    _send(env, "rx_readable.png")
    record = {"profile_id": env.asha, "document_date": "2026-10-02"}
    assert visits.by_medicines(record, ["Paracetamol", "Insulin", "Metformin"]) is None
    assert visits.by_medicines({**record, "document_date": "2026-01-02"}, ["Paracetamol"]) is None  # before it was prescribed
    assert visits.by_medicines(record, ["Paracetamol"])


def test_files_added_together_become_a_document_each_in_one_visit(env):  # noqa: F811
    found = _send_many(env, "bill_readable.png", "rx_readable.png", "rx_second_page.png", "lab_readable.png")
    by = {r["document_category"]: r for r in found}
    assert len(found) == 3 and {r["status"] for r in found} == {"done"}
    assert [len(by[c]["files"]) for c in ("prescription", "bill", "lab_report")] == [2, 1, 1]
    assert [f["page_number"] for f in by["prescription"]["files"]] == [1, 2]
    assert sorted(m["name"] for m in by["prescription"]["medicines"]) == ["AMOXICILLIN 500MG", "CETIRIZINE 10MG", "PARACETAMOL 650MG"]
    assert not by["bill"]["medicines"] and by["lab_report"]["lab_results"]
    assert {r["visit_id"] for r in found} == {by["prescription"]["visit_id"]} != {None}
    for r in found:  # the page it opens on is one of its own
        assert r["file_path"] in [f["file_path"] for f in r["files"]]


def test_pages_said_to_be_one_document_stay_one(env):  # noqa: F811
    found = _send_many(env, "bill_readable.png", "rx_readable.png", one_document="true")
    assert len(found) == 1 and len(found[0]["files"]) == 2


@pytest.mark.parametrize("answer", [None, [[0, 1]], RuntimeError("down")])
def test_pages_that_cannot_be_told_apart_stay_together(env, monkeypatch, answer):  # noqa: F811
    from app.services import ai_extractor

    def fake(_texts):
        if isinstance(answer, Exception):
            raise answer
        return answer
    monkeypatch.setattr(ai_extractor, "group_pages", fake)
    found = _send_many(env, "bill_readable.png", "rx_readable.png")
    assert len(found) == 1 and found[0]["status"] == "done"


@pytest.mark.parametrize("reply, groups", [
    ('{"documents": [[3], [2, 1]]}', [[0, 1], [2]]), ('{"documents": [[1], [2]]}', None),
    ('{"documents": [[1, 2], [2, 3]]}', None), ('{"nothing": 1}', None), ("not json", None),
])
def test_every_page_must_be_placed_exactly_once(monkeypatch, reply, groups):
    from app.services import ai_extractor
    message = SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=reply))])
    monkeypatch.setattr(ai_extractor, "_ask", lambda _p: message)
    assert ai_extractor.group_pages(["a", "b", "c"]) == groups


def test_a_retry_after_separating_changes_nothing(env):  # noqa: F811
    from app.services.record_pipeline import process_ocr
    found = _send_many(env, "bill_readable.png", "rx_readable.png")
    first = found[0]
    process_ocr(first["id"], [{"file_path": f["file_path"]} for f in first["files"]], ["image/png"])
    again = _all(env)
    assert [(r["id"], len(r["files"]), len(r["medicines"])) for r in again] == [(r["id"], len(r["files"]), len(r["medicines"])) for r in found]


def test_what_follows_a_visit_joins_it_however_late(env):  # noqa: F811
    first = visits.find_or_create(env.asha, "Dr. Rao", "2026-01-10")
    second = visits.find_or_create(env.asha, "Dr. Rao", "2026-06-10")
    find = lambda day, category: visits.find_or_create(env.asha, "Dr. Rao", day, category=category)  # noqa: E731
    assert find("2026-04-01", "bill") == first and find("2026-12-01", "bill") == second
    assert find("2026-07-01", "lab_report") == second
    assert find("2026-10-01", "lab_report") not in (first, second)  # months later: a new check-up
    assert find("2026-08-01", "prescription") not in (first, second)


def test_a_misread_name_is_the_same_doctor_and_a_different_one_is_not(env):  # noqa: F811
    first = visits.find_or_create(env.asha, "DR. ANUSHA S SHETTY", "2026-09-10")
    assert visits.find_or_create(env.asha, "Dr. ANUSHA S HETTY", "2026-09-11") == first
    ramesh = visits.find_or_create(env.asha, "Dr. Ramesh Kumar", "2026-09-10")
    assert visits.find_or_create(env.asha, "Dr. Rakesh Kumar", "2026-09-10") != ramesh


@pytest.mark.parametrize("name, shop", [
    ("Radha medical", True), ("Apollo Pharmacy", True), ("City Hospital", True), ("SRL Diagnostics", True),
    ("Dr. Lal PathLabs", False), ("Dr. Medha Rao", False), ("Meera Rao", False), (None, False),
])
def test_a_shop_is_not_a_doctor(env, name, shop):  # noqa: F811
    assert visits.is_business(name) is shop
    if shop:
        assert visits.find_or_create(env.asha, name, "2026-09-10") is None


def test_a_bill_can_be_typed_into_a_visit(env):  # noqa: F811
    rx = _send(env, "rx_readable.png")
    url = f"/api/v1/profiles/{env.asha}/bills"
    made = env.client.post(url, headers=env.auth, json={
        "bill_amount": 340, "hospital_name": " Corner Medicals ", "document_date": "2026-09-25", "visit_id": rx["visit_id"]}).json()
    assert (made["visit_id"], made["bill_amount"], made["hospital_name"], made["files"]) == (rx["visit_id"], 340, "Corner Medicals", [])
    assert made["checked_at"] and made["status"] == "done"
    assert env.client.post(url, headers=env.auth, json={"bill_amount": 0}).status_code == 422
    assert env.client.post(url, headers=env.auth, json={"bill_amount": 5, "document_date": "2999-01-01"}).status_code == 400
    assert env.client.post(url, headers=env.other_auth, json={"bill_amount": 5}).status_code == 404
    theirs = visits.find_or_create(env.stranger, "Dr. X", "2026-09-20")
    assert env.client.post(url, headers=env.auth, json={"bill_amount": 5, "visit_id": theirs}).status_code == 404


def test_two_spellings_become_one_doctor(env):  # noqa: F811
    rx = _send(env, "rx_readable.png")
    lab = _send(env, "lab_readable.png")
    _put(env, lab["id"], doctor_name="Dr. Mira Row")
    url = f"/api/v1/profiles/{env.asha}/doctors"
    r = env.client.put(url, headers=env.auth, json={"names": ["Dr. Mira Row", "Dr. Meera Rao"], "to": "Dr. Meera Rao"})
    assert r.json() == {"changed": 1}
    assert {x["doctor_name"] for x in _all(env)} == {"Dr. Meera Rao"}
    assert {v["doctor_key"] for v in env.db.tables["visits"]} == {"meera rao"}
    history = env.client.get(f"/api/v1/profiles/{env.asha}/records/{lab['id']}/history", headers=env.auth).json()
    assert ("Dr. Mira Row", "Dr. Meera Rao") in [(h["old_value"], h["new_value"]) for h in history]
    assert env.client.put(url, headers=env.other_auth, json={"names": ["x y"], "to": "Dr. Y"}).status_code == 404
    assert _get(env, rx["id"])["visit"]["doctor_name"] == "Dr. Meera Rao"
