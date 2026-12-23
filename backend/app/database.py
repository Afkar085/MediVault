import threading
import time

import httpx
from supabase import Client, create_client

from app.config import settings
from app.logger import logger


def _connect(url: str, key: str) -> Client:
    """A client for either kind of Supabase key.

    Supabase is retiring the long service_role key (early 2027, says its
    documentation) for short ones starting sb_secret_. This version of the
    library refuses those before sending anything, because they are not shaped
    like the old ones. So it is created with a stand-in and then given the real
    key, in the same two headers the newest version of the library sends. The
    key can be changed in the host's settings on any day, with no new release.
    """
    if not key.startswith("sb_"):
        return create_client(url, key)
    client = create_client(url, "stand.in.key")
    client.supabase_key = key
    client.options.headers.update({"apiKey": key, "Authorization": f"Bearer {key}"})
    return client


supabase: Client = _connect(settings.SUPABASE_URL, settings.SUPABASE_KEY)


class RetryDroppedConnection(httpx.BaseTransport):
    """Never leave a request waiting on a database connection that has died.

    The client keeps connections open between requests, and one can be closed
    at the other end without us hearing about it. Two things follow:

    * It fails at once with "server disconnected". That surfaced as a save that
      failed for no reason.
    * It says nothing at all. Vercel freezes the server between visits, and on
      waking the old connection still looks open, so the request waits many
      seconds for an answer that cannot come. The library's own idle limit does
      not help, because its clock may stop while the server is frozen.

    So connections left idle are replaced before use, judged by the wall clock,
    and a read that gets no answer in a few seconds is asked again. The second
    try always uses new connections: with HTTP/2 every request shares one, and
    retrying in the same pool could pick the same dead one.

    Only requests that are safe to send twice are retried: reads, updates and
    deletes. Inserts (POST) are not, so a row can never be added twice; a read
    through a database function (POST /rpc/...) is, and so is asking for a
    link to a file (POST /object/sign/...).
    """

    SAFE_METHODS = {"GET", "HEAD", "PATCH", "DELETE"}
    DROPPED = (httpx.RemoteProtocolError, httpx.ReadError, httpx.WriteError, httpx.ConnectError)
    IDLE_LIMIT = 5.0  # seconds
    FIRST_READ_LIMIT = 6.0  # seconds; the second try has the normal, long limit

    def __init__(self, make=lambda: httpx.HTTPTransport(http2=True), clock=time.time, first_read_limit=None):
        self._first_read_limit = first_read_limit or self.FIRST_READ_LIMIT
        self._make = make
        self._clock = clock
        self._lock = threading.Lock()
        self._inner = make()
        self._last_used = clock()

    def _current(self) -> httpx.BaseTransport:
        with self._lock:
            now = self._clock()
            if now - self._last_used > self.IDLE_LIMIT:
                self._inner = self._make()
            self._last_used = now
            return self._inner

    def _replace(self, failed: httpx.BaseTransport) -> httpx.BaseTransport:
        """New connections, once, however many requests failed on the old ones.

        The old ones are let go, not closed: another request may still be using
        them.
        """
        with self._lock:
            if self._inner is failed:
                self._inner = self._make()
            return self._inner

    def _safe_to_repeat(self, request: httpx.Request) -> bool:
        path = request.url.path
        return request.method in self.SAFE_METHODS or "/rpc/" in path or "/object/sign/" in path

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        inner = self._current()
        attempt = request
        catch = self.DROPPED
        if request.method in ("GET", "HEAD"):
            limits = dict(request.extensions.get("timeout") or {})
            limits["read"] = min(limits.get("read") or self._first_read_limit, self._first_read_limit)
            attempt = httpx.Request(
                request.method, request.url, headers=request.headers, stream=request.stream,
                extensions={**request.extensions, "timeout": limits},
            )
            catch = self.DROPPED + (httpx.ReadTimeout,)
        try:
            return inner.handle_request(attempt)
        except catch as e:
            fresh = self._replace(inner)
            if not self._safe_to_repeat(request):
                raise
            logger.info("Database connection dropped (%s); retrying %s once", type(e).__name__, request.method)
            return fresh.handle_request(request)
        finally:
            self._last_used = self._clock()

    def close(self) -> None:
        self._inner.close()


def _install_retry() -> None:
    try:
        supabase.postgrest.session._transport = RetryDroppedConnection()
        # Files are larger, so a page is given longer before it is asked again.
        supabase.storage.session._transport = RetryDroppedConnection(first_read_limit=12.0)
    except Exception as e:  # never stop the app from starting over this
        logger.warning("Could not install the database retry: %s", e)


_install_retry()
