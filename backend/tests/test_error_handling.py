"""Audit Job 5: a save that failed used to look like nothing happened.

Two causes, both fixed: an unexpected error came back with no CORS header (so
the browser could not read it), and a dropped database connection failed a
request that one retry would have saved.
"""
import httpx
import pytest
from fastapi.testclient import TestClient

from app.database import RetryDroppedConnection
from app.main import allowed_origins, app


@app.get("/api/v1/__test_boom")
def _boom():
    raise RuntimeError("something unexpected")


def test_an_unexpected_error_is_json_and_readable_by_the_app():
    origin = allowed_origins[0]
    r = TestClient(app, raise_server_exceptions=False).get("/api/v1/__test_boom", headers={"Origin": origin})
    assert r.status_code == 500
    assert r.json()["detail"].startswith("Something went wrong on our side")
    assert r.headers.get("access-control-allow-origin") == origin


class _Inner(httpx.BaseTransport):
    """Stands in for one set of connections. Fails with `error`, or answers."""

    def __init__(self, log, error=None):
        self.log, self.error = log, error

    def handle_request(self, request):
        self.log.append((self, request))
        if self.error:
            raise self.error("gone", request=request)
        return httpx.Response(200, json=[], request=request)


class _Flaky(RetryDroppedConnection):
    """The first connections have died; every later set works."""

    def __init__(self, error=httpx.RemoteProtocolError, clock=lambda: 0.0):
        self.log, errors = [], [error]
        super().__init__(make=lambda: _Inner(self.log, errors.pop() if errors else None), clock=clock)

    @property
    def sends(self):
        return len(self.log)


@pytest.fixture
def flaky():
    return _Flaky()


@pytest.mark.parametrize("method, path", [
    ("GET", "/rest/v1/records"), ("PATCH", "/rest/v1/records"), ("DELETE", "/rest/v1/medicines"),
    ("POST", "/rest/v1/rpc/check_medicine_names"), ("POST", "/storage/v1/object/sign/records/a.jpg"),
])
def test_safe_requests_are_retried_once_on_a_dropped_connection(flaky, method, path):
    r = flaky.handle_request(httpx.Request(method, "https://x.supabase.co" + path))
    assert r.status_code == 200 and flaky.sends == 2


def test_an_insert_is_never_sent_twice(flaky):
    with pytest.raises(httpx.RemoteProtocolError):
        flaky.handle_request(httpx.Request("POST", "https://x.supabase.co/rest/v1/medicines"))
    assert flaky.sends == 1


def test_the_retry_is_installed_on_the_database_client():
    from app.database import supabase
    assert isinstance(supabase.postgrest.session._transport, RetryDroppedConnection)
    assert isinstance(supabase.storage.session._transport, RetryDroppedConnection)


URL = "https://x.supabase.co/rest/v1/records"


def test_the_second_try_never_uses_the_connections_that_failed(flaky):
    flaky.handle_request(httpx.Request("GET", URL))
    assert flaky.log[0][0] is not flaky.log[1][0]


def test_a_read_that_gets_no_answer_is_asked_again_with_the_normal_limit():
    t = _Flaky(error=httpx.ReadTimeout)
    limits = {"connect": 120, "read": 120, "write": 120, "pool": 120}
    r = t.handle_request(httpx.Request("GET", URL, extensions={"timeout": limits}))
    assert r.status_code == 200
    assert [q.extensions["timeout"]["read"] for _, q in t.log] == [t.FIRST_READ_LIMIT, 120]


@pytest.mark.parametrize("method", ["PATCH", "DELETE", "POST"])
def test_a_slow_change_is_waited_for_not_repeated(method):
    t = _Flaky(error=httpx.ReadTimeout)
    with pytest.raises(httpx.ReadTimeout):
        t.handle_request(httpx.Request(method, URL))
    assert t.sends == 1


def test_connections_left_idle_are_replaced_even_before_an_insert():
    now = [0.0]
    t = _Flaky(clock=lambda: now[0])
    now[0] = 60.0
    assert t.handle_request(httpx.Request("POST", URL)).status_code == 200
    assert t.sends == 1


def test_connections_in_use_are_kept():
    now = [0.0]
    t = _Flaky(error=None, clock=lambda: now[0])
    for now[0] in (1.0, 4.0, 8.0):
        t.handle_request(httpx.Request("GET", URL))
    assert len({id(inner) for inner, _ in t.log}) == 1


def test_a_connection_that_goes_silent_costs_seconds_not_a_minute():
    """A real server whose first connection stops answering after one request."""
    import socket
    import threading
    import time

    server = socket.create_server(("127.0.0.1", 0))
    seen = []

    def serve(conn, number):
        answered = 0
        while conn.recv(65536):
            if number == 0 and answered:
                continue
            answered += 1
            conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n[]")

    def accept():
        while True:
            try:
                conn, _ = server.accept()
            except OSError:
                return
            seen.append(conn)
            threading.Thread(target=serve, args=(conn, len(seen) - 1), daemon=True).start()

    threading.Thread(target=accept, daemon=True).start()
    transport = RetryDroppedConnection(make=httpx.HTTPTransport, first_read_limit=0.3)
    with httpx.Client(transport=transport, timeout=60) as client:
        url = "http://127.0.0.1:%d/" % server.getsockname()[1]
        assert client.get(url).status_code == 200
        started = time.monotonic()
        assert client.get(url).json() == []
    assert time.monotonic() - started < 3
    assert len(seen) == 2
    server.close()
