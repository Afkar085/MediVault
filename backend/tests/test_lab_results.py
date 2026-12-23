"""Reading a lab report's numbers. A wrong number on a graph is worse than none,
so most of this is about when NOT to call something a number or a range."""
import io

import pytest

from app.services import ai_extractor, record_assembly
from app.services.lab_results import add_missing, clean, limits, number
from test_record_lifecycle import env  # noqa: F401


@pytest.mark.parametrize("text, expected", [
    ("13.4", 13.4), ("7,200", 7200), ("1,50,000", 150000), ("13.4 H", 13.4), ("5.6*", 5.6), ("6", 6),
    ("<0.5", None), ("> 200", None), ("2-4", None), ("1:80", None), ("Negative", None), ("", None), (None, None),
    ("1+", None), ("120/80", None),
])
def test_only_a_single_plain_number_is_a_number(text, expected):
    assert number(text) == expected


@pytest.mark.parametrize("text, expected", [
    ("12.0 - 15.5", (12.0, 15.5)), ("4,000 to 11,000", (4000, 11000)), ("(1.5–4.5)", (1.5, 4.5)),
    ("< 200", (None, 200)), ("Up to 40", (None, 40)), ("> 60", (60, None)),
    ("Non-reactive", (None, None)), (None, (None, None)), ("15 - 12", (None, None)),
    # More than one range on the page: we cannot know which is this person's.
    ("M: 13.0 - 17.0, F: 12.0 - 15.0", (None, None)),
    ("Desirable: < 200, Borderline: 200 - 239, High: > 240", (None, None)),
])
def test_a_range_is_only_used_when_exactly_one_is_printed(text, expected):
    assert limits(text) == expected


def test_lines_without_a_result_and_repeats_are_dropped():
    rows = [{"test": "Hb", "result": "13"}, {"test": "hb", "result": "13"}, {"test": "CBC", "result": None},
            {"test": None, "result": "4"}, "junk", {"test": "HIV", "result": "Non reactive"}]
    assert [(r["name"], r["value"], r["text"]) for r in clean(rows)] == [("Hb", 13.0, "13"), ("HIV", None, "Non reactive")]
    assert clean(None) == [] and clean({"a": 1}) == []


def test_an_added_page_never_changes_a_result_already_there():
    have = [{"name": "Hb", "text": "13"}]
    assert add_missing(have, [{"name": "HB", "text": "9"}, {"name": "TSH", "text": "2"}]) == [
        {"name": "Hb", "text": "13"}, {"name": "TSH", "text": "2"}]


def _send(env, name):  # noqa: F811
    r = env.client.post(f"/api/v1/upload/{env.asha}", headers=env.auth,
                        files=[("files", (name, io.BytesIO(env.docs[name]), "image/png"))])
    return f"/api/v1/profiles/{env.asha}/records/{r.json()['record_id']}"


def test_a_lab_report_comes_back_with_its_values(env):  # noqa: F811
    labs = env.client.get(_send(env, "lab_readable.png"), headers=env.auth).json()["lab_results"]
    assert labs[0] == {"name": "Haemoglobin", "value": 13.4, "text": "13.4", "unit": "g/dL", "low": 12.0, "high": 15.5}
    assert (labs[1]["value"], labs[1]["high"]) == (11200, 11000)
    assert (labs[2]["value"], labs[2]["text"]) == (None, "Negative")


def test_a_prescription_costs_no_extra_model_call(env):  # noqa: F811
    url = _send(env, "rx_readable.png")
    assert env.db.stats["text_calls"] == 1
    assert env.client.get(url, headers=env.auth).json()["lab_results"] is None


def test_a_correction_is_saved_with_history_and_the_number_worked_out_again(env):  # noqa: F811
    url = _send(env, "lab_readable.png")
    labs = env.client.get(url, headers=env.auth).json()["lab_results"]
    labs[0]["text"], labs[0]["value"] = "12.4", 999  # a number sent by the client is ignored
    saved = env.client.put(url, headers=env.auth, json={"lab_results": labs, "checked": True}).json()
    assert saved["lab_results"][0]["value"] == 12.4
    history = env.client.get(url + "/history", headers=env.auth).json()
    assert [h["field_name"] for h in history] == ["lab_results"]
    # Saving the same thing again is not a change.
    env.client.put(url, headers=env.auth, json={"lab_results": saved["lab_results"]})
    assert len(env.client.get(url + "/history", headers=env.auth).json()) == 1


def test_an_older_report_can_have_its_values_read_from_its_text(env):  # noqa: F811
    url = _send(env, "lab_readable.png")
    env.db.tables["records"][0]["lab_results"] = None
    r = env.client.post(url + "/reextract", headers=env.auth)
    assert r.status_code == 200 and "lab_results" in r.json()["fields_filled"]
    assert len(env.client.get(url, headers=env.auth).json()["lab_results"]) == 3


def test_the_report_is_still_saved_when_the_values_cannot_be_read(env, monkeypatch):  # noqa: F811
    def broken(_text):
        raise RuntimeError("model down")
    monkeypatch.setattr(ai_extractor, "extract_lab_rows", broken)
    body = env.client.get(_send(env, "lab_readable.png"), headers=env.auth).json()
    assert body["status"] == "done" and body["lab_results"] is None


def test_everything_works_before_the_migration_is_run(env, monkeypatch):  # noqa: F811
    monkeypatch.setattr(record_assembly, "_lab_column", False)
    url = _send(env, "lab_readable.png")
    body = env.client.get(url, headers=env.auth).json()
    assert body["status"] == "done" and "lab_results" not in body
    assert env.client.put(url, headers=env.auth, json={"lab_results": [{"name": "Hb", "text": "9"}]}).status_code == 200


def test_a_report_with_no_values_is_remembered_as_looked_at(env, monkeypatch):  # noqa: F811
    monkeypatch.setattr(ai_extractor, "extract_lab_rows", lambda _t: [])
    assert env.client.get(_send(env, "lab_readable.png"), headers=env.auth).json()["lab_results"] == []


def test_a_model_that_does_not_answer_leaves_it_to_be_tried_again(env, monkeypatch):  # noqa: F811
    monkeypatch.setattr(ai_extractor, "extract_lab_rows", lambda _t: None)
    assert env.client.get(_send(env, "lab_readable.png"), headers=env.auth).json()["lab_results"] is None
