"""Records in one database call, large files sent straight to storage, and
reading that runs inside its own request (how it has to work on Vercel)."""
import io
from datetime import datetime, timedelta, timezone

import pytest

from app.api.v1.endpoints import records as records_endpoint
from app.services import record_assembly
from test_record_lifecycle import env  # noqa: F401  (the shared fixture)


def _upload(env, name="prescription_ent.png", **data):  # noqa: F811
    name = name if name in env.docs else next(n for n in env.docs if env.docs[n])
    return env.client.post(f"/api/v1/upload/{env.asha}", headers=env.auth, data=data,
                           files=[("files", (name, io.BytesIO(env.docs[name]), "image/png"))])


def _list(env, auth=None, profile=None):  # noqa: F811
    return env.client.get(f"/api/v1/profiles/{profile or env.asha}/records", headers=auth or env.auth)


# ── one query ───────────────────────────────────────────────────────────────

def test_the_records_list_makes_one_database_call(env):  # noqa: F811
    _upload(env)
    _list(env)  # settles the one-time column checks
    before = env.db.stats["selects"], env.db.stats["writes"]
    body = _list(env).json()
    assert (env.db.stats["selects"] - before[0], env.db.stats["writes"] - before[1]) == (1, 0)
    assert body[0]["files"] and "medicines" in body[0]
    assert "profiles" not in body[0] and "record_files" not in body[0] and "_files" not in body[0]


def test_the_joined_query_never_returns_someone_elses_records(env):  # noqa: F811
    _upload(env)
    assert _list(env, auth=env.other_auth).status_code == 404
    status = env.client.get(f"/api/v1/profiles/{env.asha}/records/status", headers=env.other_auth)
    assert status.status_code == 404


def test_a_member_with_no_records_is_an_empty_list_not_an_error(env):  # noqa: F811
    r = _list(env, profile=env.ravi)
    assert (r.status_code, r.json()) == (200, [])


def test_the_list_is_the_same_when_the_joined_query_is_unavailable(env, monkeypatch):  # noqa: F811
    _upload(env)
    joined = _list(env).json()
    monkeypatch.setattr(records_endpoint, "fetch_owned_records", lambda *a, **k: None)
    separate = _list(env).json()
    assert [r["id"] for r in joined] == [r["id"] for r in separate]
    assert joined[0]["medicines"] == separate[0]["medicines"]
    assert [f["id"] for f in joined[0]["files"]] == [f["id"] for f in separate[0]["files"]]
    assert set(joined[0]) == set(separate[0])


def test_a_stuck_record_is_shown_failed_and_saved_failed(env):  # noqa: F811
    record_id = _upload(env).json()["record_id"]
    old = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()
    env.db.table("records").update({"status": "processing"}).eq("id", record_id).execute()
    env.db.table("records").update({"updated_at": old}).eq("id", record_id).execute()
    assert _list(env).json()[0]["status"] == "failed"
    assert env.db.tables["records"][0]["status"] == "failed"


def test_a_save_is_one_write_to_the_record(env):  # noqa: F811
    record_id = _upload(env).json()["record_id"]
    url = f"/api/v1/profiles/{env.asha}/records/{record_id}"
    env.client.put(url, headers=env.auth, json={"diagnosis": "warm up"})
    before = env.db.stats["writes"]
    r = env.client.put(url, headers=env.auth, json={"diagnosis": "Sinusitis", "checked": True})
    assert r.status_code == 200 and r.json()["diagnosis"] == "Sinusitis" and r.json()["checked_at"]
    assert env.db.stats["writes"] - before == 1


# ── straight to storage ─────────────────────────────────────────────────────

def _send_direct(env, contents, content_type="image/png"):  # noqa: F811
    r = env.client.post("/api/v1/uploads/slots", headers=env.auth, json={"content_types": [content_type]})
    assert r.status_code == 200
    path = r.json()["slots"][0]["path"]
    env.db.storage.upload(path, contents, {"content-type": content_type})
    return path


def test_a_file_sent_straight_to_storage_becomes_the_same_record(env):  # noqa: F811
    name = next(n for n in env.docs)
    path = _send_direct(env, env.docs[name])
    r = env.client.post(f"/api/v1/upload/{env.asha}", headers=env.auth, data={"waiting": [path]})
    assert r.status_code == 200 and r.json()["duplicate"] is False
    assert path not in env.db.storage_objects  # the waiting copy is gone
    # The same bytes through the server are recognised as the same document.
    again = _upload(env, name)
    assert again.json()["duplicate"] is True and again.json()["record_id"] == r.json()["record_id"]


def test_a_waiting_file_gets_the_same_checks(env):  # noqa: F811
    path = _send_direct(env, b"not a picture")
    r = env.client.post(f"/api/v1/upload/{env.asha}", headers=env.auth, data={"waiting": [path]})
    assert r.status_code == 400 and path not in env.db.storage_objects
    assert env.db.tables["records"] == []


@pytest.mark.parametrize("path", [
    "someone-else/incoming/00000000-0000-0000-0000-000000000000.png", "../secret.png", "x",
])
def test_only_your_own_waiting_files_can_be_named(env, path):  # noqa: F811
    r = env.client.post(f"/api/v1/upload/{env.asha}", headers=env.auth, data={"waiting": [path]})
    assert r.status_code == 400


def test_abandoned_files_are_removed_after_a_day(env):  # noqa: F811
    old, fresh = _send_direct(env, b"old"), _send_direct(env, b"fresh")
    env.db.storage_created[old] = (datetime.now(timezone.utc) - timedelta(hours=30)).isoformat()
    _send_direct(env, b"another")
    assert old not in env.db.storage_objects and fresh in env.db.storage_objects


def test_an_upload_with_nothing_in_it_is_refused(env):  # noqa: F811
    assert env.client.post(f"/api/v1/upload/{env.asha}", headers=env.auth, data={}).status_code == 400


# ── reading inside its own request ──────────────────────────────────────────

def test_a_server_that_stays_up_reads_in_the_background(env):  # noqa: F811
    body = _upload(env).json()
    assert body["read_token"] is None
    assert _list(env).json()[0]["status"] == "done"


def test_on_vercel_the_app_asks_for_the_reading_and_it_runs_once(env, monkeypatch):  # noqa: F811
    monkeypatch.setenv("VERCEL", "1")
    token = _upload(env).json()["read_token"]
    assert token and _list(env).json()[0]["status"] == "processing"

    stranger = env.client.post("/api/v1/read", headers=env.other_auth, json={"token": token})
    assert stranger.json() == {"started": False}
    assert env.client.post("/api/v1/read", headers=env.auth, json={"token": token}).json() == {"started": True}
    assert _list(env).json()[0]["status"] == "done"
    calls = env.db.stats["vision_calls"]
    assert env.client.post("/api/v1/read", headers=env.auth, json={"token": token}).json() == {"started": False}
    assert env.db.stats["vision_calls"] == calls


def test_a_read_token_is_not_a_sign_in(env, monkeypatch):  # noqa: F811
    monkeypatch.setenv("VERCEL", "1")
    token = _upload(env).json()["read_token"]
    assert _list(env, auth={"Authorization": "Bearer " + token}).status_code == 401
    sign_in = env.auth["Authorization"].split(" ")[1]
    assert env.client.post("/api/v1/read", headers=env.auth, json={"token": sign_in}).json() == {"started": False}


def test_a_failed_joined_query_is_reported_as_unavailable(monkeypatch):
    class Broken:
        def table(self, _name):
            raise RuntimeError("PGRST200")
    monkeypatch.setattr(record_assembly, "supabase", Broken())
    assert record_assembly.fetch_owned_records("p", "u", "id") is None


def test_on_vercel_a_failed_document_and_added_pages_are_read_too(env, monkeypatch):  # noqa: F811
    """Both update the record first, and the database replaces the time sent."""
    monkeypatch.setenv("VERCEL", "1")
    body = _upload(env).json()
    record_id = body["record_id"]
    read = lambda token: env.client.post("/api/v1/read", headers=env.auth, json={"token": token}).json()  # noqa: E731
    env.db.table("records").update({"status": "failed"}).eq("id", record_id).execute()
    url = f"/api/v1/profiles/{env.asha}/records/{record_id}"
    assert read(env.client.post(url + "/retry", headers=env.auth).json()["read_token"]) == {"started": True}
    assert _list(env).json()[0]["status"] == "done"
    page = [("files", ("p2.png", io.BytesIO(env.docs["rx_second_page.png"]), "image/png"))]
    assert read(env.client.post(url + "/pages", headers=env.auth, files=page).json()["read_token"]) == {"started": True}
    record = _list(env).json()[0]
    assert record["status"] == "done" and len(record["files"]) == 2
