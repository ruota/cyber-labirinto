"""Real-framework integration tests for the Python adapter.

Uses the actual frameworks (FastAPI, Starlette, Flask, Django) called through
their standard ASGI/WSGI entry points — no fake app objects. Skipped when a
framework is not installed (CI installs them all).
"""
import asyncio
import io
import json
import os
import sys

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))

from cyberlabirinto import Labirinto, LabirintoASGIMiddleware, LabirintoWSGIMiddleware  # noqa: E402
from cyberlabirinto.hash import token as _token  # noqa: E402
from cyberlabirinto.labyrinth import DATA  # noqa: E402

PREFIX = "/_" + _token("fw", "trapPrefix")[:5] + "/"
TRAP = (PREFIX + "t/").encode()
POLL = (PREFIX + "poll").encode()

HUMAN_HEADERS = {
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "accept-language": "it-IT,it;q=0.9,en;q=0.8",
    "accept-encoding": "gzip, deflate, br",
    "sec-fetch-mode": "navigate",
    "sec-fetch-site": "none",
    "cookie": "session=abc123",
}
CURL = {"user-agent": "curl/8.5.0", "accept": "*/*"}
TARPIT = {"page_delay_ms": (0, 0), "chunk_interval_ms": 5, "max_bytes_per_stream": 320, "max_duration_s": 5}


def asgi_scope(path, headers, method="GET", query="", ip="203.0.113.5"):
    return {
        "type": "http", "http_version": "1.1", "method": method, "scheme": "http",
        "path": path, "raw_path": path.encode(), "query_string": query.encode(),
        "root_path": "", "headers": [(k.encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()],
        "client": (ip, 50000), "server": ("app.example", 80),
    }


async def run_asgi(app, scope, receive=None):
    sent = []

    async def send(msg):
        sent.append(msg)

    if receive is None:
        delivered = [False]

        async def receive():
            if not delivered[0]:
                delivered[0] = True
                return {"type": "http.request", "body": b"", "more_body": False}
            await asyncio.sleep(5)
            return {"type": "http.disconnect"}

    await app(scope, receive, send)
    return sent


def body_of(sent):
    return b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")


def start_of(sent):
    return next(m for m in sent if m["type"] == "http.response.start")


def headers_of(sent):
    return dict((k.decode("latin-1").lower(), v.decode("latin-1")) for k, v in start_of(sent)["headers"])


def wsgi_environ(path, headers, method="GET", query="", ip="203.0.113.5"):
    env = {
        "REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": query,
        "REMOTE_ADDR": ip, "wsgi.url_scheme": "http", "SERVER_NAME": "app.example", "SERVER_PORT": "80",
        "wsgi.input": io.BytesIO(b""), "CONTENT_LENGTH": "",
    }
    for k, v in headers.items():
        env["HTTP_" + k.upper().replace("-", "_")] = v
    return env


def call_wsgi(app, env):
    captured = {}

    def start_response(status, headers, exc_info=None):
        captured["status"] = int(status.split()[0])
        captured["headers"] = dict((k.lower(), v) for k, v in headers)

    result = app(env, start_response)
    try:
        body = b"".join(c if isinstance(c, bytes) else c.encode() for c in result)
    finally:
        close = getattr(result, "close", None)
        if close:
            close()
    return captured["status"], captured["headers"], body


# ---------------------------------------------------------------------------
# FastAPI / Starlette (ASGI)
# ---------------------------------------------------------------------------

def _fastapi_app():
    from fastapi import FastAPI
    from fastapi.responses import HTMLResponse, JSONResponse

    app = FastAPI()
    app.add_middleware(LabirintoASGIMiddleware, secret="fw", tarpit=TARPIT)

    @app.get("/pricing", response_class=HTMLResponse)
    def pricing():
        return "<html><body><h1>REAL FASTAPI</h1></body></html>"

    @app.get("/api/real")
    def api():
        return JSONResponse({"real": True, "source": "fastapi"})

    @app.get("/export/users.csv")
    def export():
        return HTMLResponse("should be replaced by the maze for bots")

    return app


def test_fastapi_app_human_bot_and_json_passthrough():
    pytest.importorskip("fastapi")
    app = _fastapi_app()

    human = asyncio.run(run_asgi(app, asgi_scope("/pricing", HUMAN_HEADERS)))
    assert start_of(human)["status"] == 200
    body = body_of(human)
    assert b"REAL FASTAPI" in body
    assert TRAP in body and b'aria-hidden="true" tabindex="-1"' in body
    assert int(headers_of(human)["content-length"]) == len(body)

    api = asyncio.run(run_asgi(app, asgi_scope("/api/real", HUMAN_HEADERS, ip="203.0.113.6")))
    assert json.loads(body_of(api)) == {"real": True, "source": "fastapi"}
    assert TRAP not in body_of(api)
    assert "content-length" in headers_of(api)

    statuses = []
    bodies = []
    for _ in range(8):
        sent = asyncio.run(run_asgi(app, asgi_scope("/pricing", CURL, ip="198.51.100.7")))
        statuses.append(start_of(sent)["status"])
        bodies.append(body_of(sent))
        if statuses[-1] == 429:
            break
    assert statuses[0] == 200 and b"REAL FASTAPI" in bodies[0], "first curl request only monitored"
    fake = [b for b in bodies if b"REAL FASTAPI" not in b and TRAP in b]
    assert fake, "expected a labyrinth page"
    assert 429 in statuses
    assert int(headers_of(sent).get("retry-after", "0")) >= 1

    # stream is intercepted before reaching the FastAPI route
    stream_sent = None
    for _ in range(6):
        stream_sent = asyncio.run(run_asgi(app, asgi_scope("/export/users.csv", CURL, ip="198.51.100.8")))
        if "csv" in headers_of(stream_sent).get("content-type", ""):
            break
    assert "csv" in headers_of(stream_sent)["content-type"]
    data = body_of(stream_sent)
    assert 50 < len(data) <= 320
    assert data.startswith(b"id,email,name")


def test_starlette_app():
    pytest.importorskip("starlette")
    from starlette.applications import Starlette
    from starlette.responses import HTMLResponse, JSONResponse
    from starlette.routing import Route

    async def pricing(request):
        return HTMLResponse("<html><body><h1>REAL STARLETTE</h1></body></html>")

    async def api(request):
        return JSONResponse({"real": True})

    inner = Starlette(routes=[Route("/pricing", pricing), Route("/api/real", api)])
    app = LabirintoASGIMiddleware(inner, secret="fw", tarpit=TARPIT)

    human = asyncio.run(run_asgi(app, asgi_scope("/pricing", HUMAN_HEADERS)))
    body = body_of(human)
    assert b"REAL STARLETTE" in body and TRAP in body
    assert int(headers_of(human)["content-length"]) == len(body)

    passthrough = asyncio.run(run_asgi(app, asgi_scope("/api/real", HUMAN_HEADERS, ip="203.0.113.9")))
    assert json.loads(body_of(passthrough)) == {"real": True}

    statuses = []
    for _ in range(8):
        sent = asyncio.run(run_asgi(app, asgi_scope("/admin/users", CURL, ip="198.51.100.10")))
        statuses.append(start_of(sent)["status"])
        if statuses[-1] == 429:
            break
    assert 429 in statuses


# ---------------------------------------------------------------------------
# Flask (WSGI)
# ---------------------------------------------------------------------------

def _flask_app():
    from flask import Flask, jsonify

    app = Flask(__name__)

    @app.get("/pricing")
    def pricing():
        return "<html><body><h1>REAL FLASK</h1></body></html>"

    @app.get("/api/real")
    def api():
        return jsonify({"real": True, "source": "flask"})

    @app.get("/big")
    def big():
        return "<html><body>" + ("x" * 140000) + "</body></html>"

    app.wsgi_app = LabirintoWSGIMiddleware(app.wsgi_app, secret="fw", tarpit=TARPIT)
    return app


def test_flask_app_human_injection_and_bot():
    pytest.importorskip("flask")
    app = _flask_app()

    status, headers, body = call_wsgi(app, wsgi_environ("/pricing", HUMAN_HEADERS))
    assert status == 200
    assert b"REAL FLASK" in body
    assert TRAP in body and b'aria-hidden="true" tabindex="-1"' in body
    assert int(headers["content-length"]) == len(body)
    assert "etag" not in headers

    status, headers, body = call_wsgi(app, wsgi_environ("/api/real", HUMAN_HEADERS, ip="203.0.113.10"))
    assert status == 200
    assert json.loads(body) == {"real": True, "source": "flask"}
    assert TRAP not in body

    status, headers, body = call_wsgi(app, wsgi_environ("/big", HUMAN_HEADERS, ip="203.0.113.11"))
    assert status == 200
    assert len(body) > 140000 and TRAP not in body, "oversized html must pass through untouched"

    statuses = []
    for _ in range(8):
        status, headers, body = call_wsgi(app, wsgi_environ("/pricing", CURL, ip="198.51.100.12"))
        statuses.append(status)
        if status == 429:
            assert int(headers["retry-after"]) >= 1
            break
    assert statuses[0] == 200
    assert 429 in statuses

    # a tarpitted bot requesting a maze route gets the fake Customers page
    fake_seen = False
    for _ in range(4):
        status, headers, body = call_wsgi(app, wsgi_environ("/admin/users", CURL, ip="198.51.100.13"))
        if status == 200 and b"Customers" in body:
            fake_seen = True
            break
        if status == 429:
            # blocked before a page was served: another identity will get the maze
            continue
    assert fake_seen

    # stream through the WSGI middleware
    stream_seen = False
    for _ in range(6):
        status, headers, body = call_wsgi(app, wsgi_environ("/export/users.csv", CURL, ip="198.51.100.14"))
        if "csv" in headers.get("content-type", ""):
            stream_seen = True
            assert 50 < len(body) <= 320
            assert body.startswith(b"id,email,name")
            break
    assert stream_seen


# ---------------------------------------------------------------------------
# Django (ASGI + WSGI)
# ---------------------------------------------------------------------------

def _django_setup():
    django = pytest.importorskip("django")
    from django.conf import settings

    if not settings.configured:
        settings.configure(
            DEBUG=True, SECRET_KEY="test-secret", ROOT_URLCONF=__name__, ALLOWED_HOSTS=["*"],
            MIDDLEWARE=[], INSTALLED_APPS=[], DATABASES={},
        )
        django.setup()
    return django


def _django_urlpatterns():
    from django.http import HttpResponse, JsonResponse
    from django.urls import path

    def pricing(request):
        return HttpResponse("<html><body><h1>REAL DJANGO</h1></body></html>")

    def api(request):
        return JsonResponse({"real": True, "source": "django"})

    return [path("pricing", pricing), path("api/real", api)]


urlpatterns = []


def test_django_asgi_and_wsgi():
    _django_setup()
    global urlpatterns
    urlpatterns = _django_urlpatterns()

    from django.core.asgi import get_asgi_application
    from django.core.wsgi import get_wsgi_application

    asgi_inner = get_asgi_application()
    asgi_app = LabirintoASGIMiddleware(asgi_inner, secret="fw", tarpit=TARPIT)
    scope_headers = dict(HUMAN_HEADERS)
    scope_headers["host"] = "app.example"
    human = asyncio.run(run_asgi(asgi_app, asgi_scope("/pricing", scope_headers)))
    body = body_of(human)
    assert start_of(human)["status"] == 200
    assert b"REAL DJANGO" in body and TRAP in body
    assert int(headers_of(human)["content-length"]) == len(body)

    api = asyncio.run(run_asgi(asgi_app, asgi_scope("/api/real", scope_headers, ip="203.0.113.20")))
    assert json.loads(body_of(api)) == {"real": True, "source": "django"}

    statuses = []
    for _ in range(8):
        sent = asyncio.run(run_asgi(asgi_app, asgi_scope("/admin/users", CURL, ip="198.51.100.21")))
        statuses.append(start_of(sent)["status"])
        if statuses[-1] == 429:
            break
    assert 429 in statuses

    wsgi_inner = get_wsgi_application()
    wsgi_app = LabirintoWSGIMiddleware(wsgi_inner, secret="fw", tarpit=TARPIT)
    env = wsgi_environ("/pricing", HUMAN_HEADERS)
    env["HTTP_HOST"] = "app.example"
    status, headers, body = call_wsgi(wsgi_app, env)
    assert status == 200
    assert b"REAL DJANGO" in body and TRAP in body
    assert int(headers["content-length"]) == len(body)

    env2 = wsgi_environ("/admin/users", CURL, ip="198.51.100.22")
    env2["HTTP_HOST"] = "app.example"
    statuses = []
    for _ in range(8):
        status, headers, body = call_wsgi(wsgi_app, env2)
        statuses.append(status)
        if status == 429:
            break
    assert 429 in statuses


# ---------------------------------------------------------------------------
# Adapter-level details independent of framework
# ---------------------------------------------------------------------------

def test_wsgi_head_requests_are_not_modified_and_errors_pass_through():
    class App:
        def __call__(self, environ, start_response):
            if environ["PATH_INFO"] == "/boom":
                raise RuntimeError("inner app failure")
            start_response("200 OK", [("Content-Type", "text/html; charset=utf-8")])
            return [b"<html><body>REAL</body></html>"]

    mw = LabirintoWSGIMiddleware(App(), secret="fw", tarpit=TARPIT)
    status, headers, body = call_wsgi(mw, wsgi_environ("/x", HUMAN_HEADERS, method="HEAD"))
    assert status == 200 and body == b"<html><body>REAL</body></html>"

    # errors from the inner app must propagate unchanged (fail-open concerns only the labirinto itself)
    with pytest.raises(RuntimeError):
        call_wsgi(mw, wsgi_environ("/boom", HUMAN_HEADERS, ip="203.0.113.30"))


def test_python_block_mode_tarpit_keeps_serving_fake_pages():
    t = [1700000000000.0]
    lab = Labirinto(secret="py", block_mode="tarpit", now=lambda: t[0], tarpit={"page_delay_ms": (0, 0)})
    d = None
    for _ in range(10):
        d = lab.inspect(ip="198.51.100.40", path="/admin/users", method="GET", headers=CURL)
    assert d["action"] == "block"
    assert d["mode"] == "tarpit"
    assert d["page"] is not None and "Customers" in d["page"]["body"]
    assert d["retryAfterSec"] >= 1
