"""Creating an account, signing in, and deleting everything."""
from test_record_lifecycle import env, upload  # noqa: F401

NEW = {"email": "new@example.com", "password": "a-good-password", "name": "Meera"}


def _post(env, path, body):  # noqa: F811
    return env.client.post("/api/v1/auth" + path, json=body)


def test_a_new_account_is_signed_in_with_one_member_and_nothing_of_anyone_elses(env):  # noqa: F811
    upload(env, env.asha, "rx_readable.png")
    tokens = _post(env, "/register", NEW)
    assert tokens.status_code == 200 and tokens.json()["refresh_token"]
    auth = {"Authorization": "Bearer " + tokens.json()["access_token"]}
    members = env.client.get("/api/v1/profiles", headers=auth).json()
    assert [(m["name"], m["relationship"]) for m in members] == [("Meera", "Self")]
    assert env.client.get(f"/api/v1/profiles/{members[0]['id']}/records", headers=auth).json() == []
    assert NEW["password"] not in str(env.db.tables["users"])


def test_an_email_can_only_be_used_once(env):  # noqa: F811
    _post(env, "/register", NEW)
    again = _post(env, "/register", NEW)
    assert again.status_code == 400 and "already" in again.json()["detail"]
    assert len([u for u in env.db.tables["users"] if u["email"] == NEW["email"]]) == 1


def test_signing_in_out_and_staying_in(env):  # noqa: F811
    _post(env, "/register", NEW)
    sign_in = {k: NEW[k] for k in ("email", "password")}
    first = _post(env, "/login", sign_in).json()
    renewed = _post(env, "/refresh", {"refresh_token": first["refresh_token"]})
    assert renewed.status_code == 200 and renewed.json()["refresh_token"] != first["refresh_token"]
    last = renewed.json()["refresh_token"]
    assert _post(env, "/logout", {"refresh_token": last}).status_code == 200
    assert _post(env, "/refresh", {"refresh_token": last}).status_code == 401
    assert _post(env, "/login", {**sign_in, "password": "not-the-password"}).status_code == 401


def test_deleting_the_account_removes_everything_of_theirs_and_only_theirs(env):  # noqa: F811
    upload(env, env.asha, "rx_readable.png")
    upload(env, env.ravi, "bill_readable.png")
    theirs = env.client.post(f"/api/v1/upload/{env.stranger}", headers=env.other_auth,
                             files=[("files", ("l.png", env.docs["lab_readable.png"], "image/png"))]).json()
    assert env.client.delete("/api/v1/auth/account", headers=env.auth).status_code == 200
    assert [p["id"] for p in env.db.tables["profiles"]] == [env.stranger]
    assert [r["id"] for r in env.db.tables["records"]] == [theirs["record_id"]]
    for table in ("medicines", "visits"):
        assert env.db.tables[table] == []
    left = {f["file_path"] for f in env.db.tables["record_files"]}
    assert len(left) == 1
    assert all(any(path.split(".")[0] in stored for path in left) for stored in env.db.storage_objects), env.db.storage_objects.keys()
