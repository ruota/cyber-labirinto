"""ASGI and WSGI middleware adapters (FastAPI, Starlette, Django, Flask, ...).

Both wrap an existing application. Humans and allowed traffic go straight to
the inner app; tarpitted clients receive random fake pages or infinite paced
exports; blocked clients receive 429 (or the endless fake check page when
block_mode='blackhole')."""
import asyncio
import time

from .core import Labirinto
from .labyrinth import honeypot_snippet  # noqa: F401 (re-exported for tests)

_DENY_BODY = (
    b"<!doctype html><html><head><meta charset=\"utf-8\"><title>Too Many Requests</title></head>"
    b"<body><h1>429 Too Many Requests</h1><p>Please slow down and try again later.</p></body></html>"
)


def _base_headers(content_type):
    return [
        (b"content-type", content_type.encode("latin-1")),
        (b"cache-control", b"no-store, no-cache, must-revalidate, private"),
        (b"x-robots-tag", b"noindex, nofollow, noarchive, nosnippet"),
        (b"x-content-type-options", b"nosniff"),
        (b"referrer-policy", b"no-referrer"),
    ]


def _client_ip(headers, fallback=""):
    return (
        headers.get("cf-connecting-ip")
        or headers.get("x-real-ip")
        or (headers.get("x-forwarded-for", "").split(",")[0].strip() or None)
        or headers.get("true-client-ip")
        or fallback
    )


def inject_honeypot(body, snippet):
    """Insert the invisible honeypot snippet before </body> (bytes)."""
    idx = body.lower().rfind(b"</body>")
    ins = snippet.encode("utf-8")
    if idx == -1:
        return body + ins
    return body[:idx] + ins + body[idx:]


class LabirintoASGIMiddleware:
    def __init__(self, app, **config):
        self.app = app
        self.lab = Labirinto(**config)

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)
        headers = {}
        for k, v in scope.get("headers") or []:
            try:
                headers[k.decode("latin-1").lower()] = v.decode("latin-1")
            except Exception:
                pass
        client = scope.get("client") or ("", 0)
        ip = _client_ip(headers, client[0] if client else "")
        query = (scope.get("query_string") or b"").decode("latin-1")
        d = self.lab.inspect(ip=ip, path=scope.get("path", "/"), method=scope.get("method", "GET"),
                             query=query, headers=headers)

        if d["action"] in ("pass", "monitor"):
            if d.get("inject") and self.lab.inject_honeypots and (scope.get("method") or "GET").upper() != "HEAD":
                return await self._injecting_app(scope, receive, send, d["bot_id"])
            return await self.app(scope, receive, send)

        if d["action"] == "block" and (d.get("mode") == "deny" or not d.get("page")):
            await send({"type": "http.response.start", "status": 429,
                        "headers": _base_headers("text/html; charset=utf-8") + [
                            (b"retry-after", str(d.get("retryAfterSec", 60)).encode("latin-1")),
                            (b"content-length", str(len(_DENY_BODY)).encode("latin-1")),
                        ]})
            await send({"type": "http.response.body", "body": _DENY_BODY, "more_body": False})
            return

        page = d.get("page")
        if page is None:
            await send({"type": "http.response.start", "status": 403, "headers": _base_headers("text/plain")})
            await send({"type": "http.response.body", "body": b"Forbidden", "more_body": False})
            return

        if page.get("stream"):
            await self._stream(page, receive, send)
            return

        delay = page.get("delay_ms", 0) / 1000.0
        if delay > 0:
            await asyncio.sleep(delay)
        body = page["body"].encode("utf-8")
        await send({"type": "http.response.start", "status": page.get("status", 200),
                    "headers": _base_headers(page["content_type"]) + [
                        (b"content-length", str(len(body)).encode("latin-1")),
                    ]})
        await send({"type": "http.response.body", "body": body, "more_body": False})

    async def _injecting_app(self, scope, receive, send, bot_id):
        """Buffer small HTML responses and inject the honeypot; pass everything else through."""
        status = None
        headers = []
        chunks = []
        size = 0
        max_bytes = 131072
        passthrough = False
        snippet = self.lab.snippet(bot_id, scope.get("path", ""))

        async def send_wrapper(message):
            nonlocal status, headers, passthrough, size
            mtype = message.get("type")
            if mtype == "http.response.start":
                status = message.get("status", 200)
                headers = list(message.get("headers") or [])
                hl = {k.lower(): v for k, v in headers}
                ct = hl.get(b"content-type", b"").decode("latin-1")
                if "text/html" not in ct.lower() or b"content-encoding" in hl or status in (204, 304):
                    passthrough = True
                    await send({"type": "http.response.start", "status": status, "headers": headers})
                return
            if mtype != "http.response.body":
                return
            if passthrough:
                await send(message)
                return
            body = message.get("body", b"") or b""
            if size + len(body) > max_bytes:
                passthrough = True
                await send({"type": "http.response.start", "status": status or 200, "headers": headers})
                if chunks:
                    await send({"type": "http.response.body", "body": b"".join(chunks), "more_body": True})
                    chunks.clear()
                await send(message)
                return
            chunks.append(body)
            size += len(body)
            if message.get("more_body", False):
                return
            full = b"".join(chunks)
            chunks.clear()
            injected = inject_honeypot(full, snippet)
            new_headers = [(k, v) for k, v in headers if k.lower() not in (b"content-length", b"etag")]
            new_headers.append((b"content-length", str(len(injected)).encode("latin-1")))
            await send({"type": "http.response.start", "status": status or 200, "headers": new_headers})
            await send({"type": "http.response.body", "body": injected, "more_body": False})

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            if status is not None and not passthrough and not chunks:
                pass
            raise

    async def _stream(self, page, receive, send):
        t = self.lab.tarpit
        interval = max(0.01, t.get("chunk_interval_ms", 200) / 1000.0)
        jitter = t.get("pacing_jitter", 0.3)
        max_bytes = t.get("max_bytes_per_stream", 2000)
        max_duration = t.get("max_duration_s", 600)
        gen = page["stream"]
        await send({"type": "http.response.start", "status": 200, "headers": _base_headers(page["content_type"])})
        sent = 0
        start = time.monotonic()
        disconnected = False

        async def watch_disconnect():
            nonlocal disconnected
            try:
                while True:
                    msg = await receive()
                    if msg.get("type") == "http.disconnect":
                        disconnected = True
                        return
            except Exception:
                return

        watch = asyncio.ensure_future(watch_disconnect())
        try:
            while not disconnected and sent < max_bytes and (time.monotonic() - start) < max_duration:
                await asyncio.sleep(interval * (1 - jitter + __import__("random").random() * 2 * jitter))
                if disconnected:
                    break
                chunk = next(gen).encode("utf-8")
                remaining = max_bytes - sent
                if len(chunk) > remaining:
                    chunk = chunk[:remaining]
                sent += len(chunk)
                await send({"type": "http.response.body", "body": chunk, "more_body": True})
            await send({"type": "http.response.body", "body": b"", "more_body": False})
        finally:
            watch.cancel()


class LabirintoWSGIMiddleware:
    def __init__(self, app, **config):
        self.app = app
        self.lab = Labirinto(**config)

    def _injecting_call(self, environ, start_response, bot_id):
        """Buffer small HTML responses, inject the honeypot, fix Content-Length.
        Anything non-HTML, compressed, HEAD or larger than 128 KiB streams
        through untouched (same behaviour as the JS injector)."""
        state = {"status": None, "headers": None, "written": []}
        max_bytes = 131072

        def capture(status, headers, exc_info=None):
            state["status"] = status
            state["headers"] = list(headers)

            def write(data):
                if isinstance(data, str):
                    data = data.encode("utf-8")
                state["written"].append(data)

            return write

        app_iter = iter(self.app(environ, capture))
        buffered = list(state["written"])
        state["written"] = []
        size = sum(len(c) for c in buffered)
        overflow = None
        for chunk in app_iter:
            if isinstance(chunk, str):
                chunk = chunk.encode("utf-8")
            if size + len(chunk) > max_bytes:
                overflow = chunk
                break
            buffered.append(chunk)
            size += len(chunk)

        status = state["status"]
        headers = state["headers"]
        if status is None or headers is None:
            # App never called start_response: behave like the inner app would.
            return buffered + ([overflow] if overflow is not None else []) + list(app_iter)

        hdrs = {k.lower(): v for k, v in headers}
        ct = hdrs.get("content-type", "")
        injectable = ("text/html" in ct.lower()) and ("content-encoding" not in hdrs) \
            and not status.startswith(("204", "304"))

        if injectable and overflow is None:
            body = inject_honeypot(b"".join(buffered), self.lab.snippet(bot_id, environ.get("PATH_INFO", "")))
            new_headers = [(k, v) for k, v in headers if k.lower() not in ("content-length", "etag")]
            new_headers.append(("Content-Length", str(len(body))))
            start_response(status, new_headers)
            close = getattr(app_iter, "close", None)
            if close:
                close()
            return [body]

        start_response(status, headers)

        def passthrough():
            try:
                for b in buffered:
                    yield b
                if overflow is not None:
                    yield overflow
                for rest in app_iter:
                    yield rest if isinstance(rest, bytes) else rest.encode("utf-8")
            finally:
                close = getattr(app_iter, "close", None)
                if close:
                    close()

        return passthrough()

    def __call__(self, environ, start_response):
        headers = {}
        for key, value in environ.items():
            if key.startswith("HTTP_"):
                headers[key[5:].replace("_", "-").lower()] = value
        if environ.get("CONTENT_TYPE"):
            headers["content-type"] = environ["CONTENT_TYPE"]
        if environ.get("CONTENT_LENGTH"):
            headers["content-length"] = str(environ["CONTENT_LENGTH"])
        ip = _client_ip(headers, environ.get("REMOTE_ADDR", ""))
        d = self.lab.inspect(ip=ip, path=environ.get("PATH_INFO", "/"),
                             method=environ.get("REQUEST_METHOD", "GET"),
                             query=environ.get("QUERY_STRING", ""), headers=headers)
        if d["action"] in ("pass", "monitor"):
            if d.get("inject") and self.lab.inject_honeypots and environ.get("REQUEST_METHOD", "GET").upper() != "HEAD":
                return self._injecting_call(environ, start_response, d["bot_id"])
            return self.app(environ, start_response)

        if d["action"] == "block" and (d.get("mode") == "deny" or not d.get("page")):
            start_response("429 Too Many Requests", [
                ("Content-Type", "text/html; charset=utf-8"),
                ("Cache-Control", "no-store"),
                ("Retry-After", str(d.get("retryAfterSec", 60))),
                ("Content-Length", str(len(_DENY_BODY))),
            ])
            return [_DENY_BODY]

        page = d.get("page")
        if page is None:
            start_response("403 Forbidden", [("Content-Type", "text/plain")])
            return [b"Forbidden"]

        status = page.get("status", 200)
        status_line = "{} {}".format(status, {200: "OK", 404: "Not Found"}.get(status, "OK"))
        if page.get("stream"):
            # NOTE: WSGI streaming blocks a worker thread while pacing chunks.
            # Prefer the ASGI middleware or the Node reverse proxy in production;
            # keep max_bytes_per_stream small for WSGI.
            t = self.lab.tarpit
            interval = max(0.01, t.get("chunk_interval_ms", 200) / 1000.0)
            max_bytes = t.get("max_bytes_per_stream", 2000)
            max_duration = t.get("max_duration_s", 600)

            def generate():
                gen = page["stream"]
                sent = 0
                start = time.monotonic()
                while sent < max_bytes and (time.monotonic() - start) < max_duration:
                    time.sleep(interval)
                    chunk = next(gen).encode("utf-8")
                    remaining = max_bytes - sent
                    if len(chunk) > remaining:
                        chunk = chunk[:remaining]
                    sent += len(chunk)
                    yield chunk

            start_response(status_line, [
                ("Content-Type", page["content_type"]),
                ("Cache-Control", "no-store, no-cache, must-revalidate, private"),
                ("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet"),
            ])
            return generate()

        delay = page.get("delay_ms", 0) / 1000.0
        if delay > 0:
            time.sleep(delay)
        body = page["body"].encode("utf-8")
        start_response(status_line, [
            ("Content-Type", page["content_type"]),
            ("Cache-Control", "no-store, no-cache, must-revalidate, private"),
            ("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet"),
            ("Content-Length", str(len(body))),
        ])
        return [body]
