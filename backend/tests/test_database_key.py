"""Both kinds of Supabase key work, and each is sent the way Supabase expects."""
import httpx
import pytest

from app.database import _connect

OLD = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature"
NEW = "sb_secret_abc123_DEF-456"


@pytest.mark.parametrize("key", [OLD, NEW])
def test_every_request_carries_the_key_and_never_the_stand_in(key):
    sent = []

    def answer(request):
        sent.append(request)
        return httpx.Response(200, json=[])

    client = _connect("https://x.supabase.co", key)
    for session in (client.postgrest.session, client.storage.session):
        session._transport = httpx.MockTransport(answer)
        session._mounts = {}  # a proxy on the machine running the tests
    client.table("records").select("id").execute()
    client.rpc("check_medicine_names", {"names": []}).execute()
    client.storage.from_("medical-records").list("folder")
    assert len(sent) == 3
    for request in sent:
        assert request.headers["apikey"] == key
        assert request.headers["authorization"] == "Bearer " + key
