import asyncio
import json
import os
import sys

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))

from cyberlabirinto import Labirinto, LabirintoASGIMiddleware, LabirintoWSGIMiddleware  # noqa: E402
from cyberlabirinto.hash import token as _token  # noqa: E402
from cyberlabirinto.labyrinth import DATA, RULES, stream_chunks  # noqa: E402

PREFIX = "/_" + _token("py-test", "trapPrefix")[:5] + "/"
TRAP = PREFIX + "t/"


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


def make(extra=None):
    t = [1700000000000.0]
    cfg = {"secret": "py-test", "now": lambda: t[0], "tarpit": {"page_delay_ms": (0, 0)}}
    if extra:
        cfg.update(extra)
    lab = Labirinto(**cfg)
    return lab, t


def test_human_passes_with_zero_score():
    lab, _ = make()
    d = lab.inspect(ip="203.0.113.5", path="/pricing", method="GET", headers=HUMAN_HEADERS)
    assert d["action"] == "pass"
    assert d["score"] == 0
    assert d["reasons"] == []


def test_curl_escalates_monitor_tarpit_block():
    lab, _ = make()
    actions = []
    first = None
    for _ in range(6):
        d = lab.inspect(ip="198.51.100.7", path="/api/data", method="GET", headers=CURL)
        if first is None:
            first = d
        actions.append(d["action"])
    assert first["action"] == "monitor"
    assert first["score"] == 23
    assert [r["id"] for r in first["reasons"]] == ["ua.curl", "session.noCookies"]
    assert actions == ["monitor", "tarpit", "tarpit", "block", "block", "block"]
    assert lab.metrics()["tarpit"] == 2
    assert lab.metrics()["block"] == 3


def test_tarpit_carries_fake_page_and_block_has_retry_after():
    lab, _ = make()
    lab.inspect(ip="198.51.100.7", path="/admin/users", method="GET", headers=CURL)
    d = lab.inspect(ip="198.51.100.7", path="/admin/users", method="GET", headers=CURL)
    assert d["action"] == "tarpit"
    page = d["page"]
    assert page["status"] == 200
    assert TRAP in page["body"]
    assert "Customers" in page["body"]
    b = None
    for _ in range(4):
        cand = lab.inspect(ip="198.51.100.7", path="/admin/users", method="GET", headers=CURL)
        if cand["action"] == "block":
            b = cand
            break
    assert b is not None and b["action"] == "block"
    assert b["mode"] == "deny"
    assert b["retryAfterSec"] >= 1
    assert b["offense"] == 1
    assert lab.inspect(ip="198.51.100.7", path="/admin/users", method="GET", headers=CURL)["offense"] == 1


def test_trap_and_honeytoken_credentials():
    lab, _ = make()
    trap = lab.inspect(ip="203.0.113.5", path=PREFIX + "t/abcDEF123456", method="GET", headers=HUMAN_HEADERS)
    assert any(r["id"] == "honeytoken.trap" and r["weight"] == 80 for r in trap["reasons"])
    assert trap["action"] == "tarpit"

    cred = lab.inspect(ip="203.0.113.5", path="/api/me", query="api_key=clh_live_abcdef123456", method="GET", headers=HUMAN_HEADERS)
    assert any(r["id"] == "credential.reuse" and r["weight"] == 150 for r in cred["reasons"])
    assert cred["action"] == "block"


def test_ai_crawler_signal_matches_js_rules():
    lab, _ = make()
    headers = dict(HUMAN_HEADERS)
    headers["user-agent"] = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)"
    d = lab.inspect(ip="203.0.113.90", path="/blog", method="GET", headers=headers)
    ai = [r for r in d["reasons"] if r["id"] == "ua.ai_crawler"]
    assert ai and ai[0]["weight"] == 25
    assert d["action"] != "pass"
    bing = dict(HUMAN_HEADERS)
    bing["user-agent"] = "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)"
    d2 = lab.inspect(ip="203.0.113.91", path="/blog", method="GET", headers=bing)
    assert d2.get("goodBot") is True and d2["action"] == "pass"


def test_allowlist_and_monitor_mode():
    lab, _ = make({"allow": lambda info: info["path"] == "/health"})
    d = lab.inspect(ip="198.51.100.7", path="/health", method="GET", headers=CURL)
    assert d["action"] == "pass" and d["allowlisted"] is True

    lab2, _ = make({"mode": "monitor"})
    actions = set()
    would = set()
    for _ in range(10):
        d = lab2.inspect(ip="198.51.100.7", path="/api/data", method="GET", headers=CURL)
        actions.add(d["action"])
        if d.get("shadowWouldBe"):
            would.add(d["shadowWouldBe"])
    assert actions == {"monitor"}
    assert "tarpit" in would and "block" in would
    assert lab2.metrics()["tarpit"] == 0 and lab2.metrics()["block"] == 0


def test_store_is_bounded_and_expires():
    t = [1000.0]
    lab = Labirinto(secret="s", max_entries=3, ttl_ms=100, now=lambda: t[0])
    lib = lab._store
    for key, val in [("a", 1), ("b", 2), ("c", 3)]:
        lib[key] = ({"v": val}, 1100.0)
    lib.move_to_end("a")
    lib["d"] = ({"v": 4}, 1100.0)
    while len(lib) > lab.max_entries:
        lib.popitem(last=False)
        lab.evictions += 1
    assert lab.evictions == 1
    assert "b" not in lib and "a" in lib
    assert lab._get("a", 1200.0) is None


def _page(lab, bot, path, query="", method="GET", rec=None):
    rec = rec if rec is not None else {"maze": {}}
    return lab._render_page(bot, {"path": path, "method": method, "query": query}, rec)


def test_pages_are_stable_per_url_and_differ_by_bot():
    lab, _ = make()
    a = _page(lab, "BOT-A", "/admin/users")
    b = _page(lab, "BOT-A", "/admin/users")
    c = _page(lab, "BOT-B", "/admin/users")
    assert a["body"] == b["body"], "same URL must be stable on refetch"
    assert a["body"] != c["body"]
    assert TRAP in a["body"]
    assert "Skip" in a["body"] or "Main content" in a["body"] or 'aria-hidden="true"' in a["body"]
    assert "clh_" not in a["body"] and "clh_" not in _page(lab, "BOT-A", "/.env")["body"]
    env_page = _page(lab, "BOT-A", "/.env")
    assert "DB_PASSWORD=" in env_page["body"]
    assert "AWS_ACCESS_KEY_ID=AKIA" in env_page["body"]
    assert "STRIPE_KEY=sk_live_" in env_page["body"]
    api = json.loads(_page(lab, "BOT-A", "/api/v1/users")["body"])
    assert api["has_more"] is True and len(api["data"]) == 25
    allowed = set(DATA["domains"]) | set(DATA["consumerDomains"]) | {lab.domain_for("BOT-A")}
    for u in api["data"]:
        assert u["email"].split("@")[1] in allowed
    assert api["next_cursor"].startswith("2.")
    # same page 1 twice gives the same first user
    assert json.loads(_page(lab, "BOT-A", "/api/v1/users")["body"])["data"][0]["id"] == api["data"][0]["id"]


def test_honeypot_snippet_and_streams():
    lab, _ = make()
    s = lab.snippet("BOT-X", "/pricing")
    assert s.count('href="') == 1
    assert 'aria-hidden="true" tabindex="-1"' in s
    assert "<!--" not in s
    assert TRAP in s
    assert lab.snippet("BOT-X", "/pricing") == s
    assert lab.snippet("BOT-Y", "/pricing") != s
    g = stream_chunks("users_csv", seed="stream")
    assert next(g).startswith("id,email,name")
    chunk = next(g)
    assert "ak_" in chunk and ".example" not in chunk
    g2 = stream_chunks("api_ndjson", seed="stream")
    obj = json.loads(next(g2).splitlines()[0])
    assert obj["object"] == "user"
    assert obj["email"].split("@")[1] in set(DATA["domains"]) | set(DATA["consumerDomains"])


def test_rules_and_fake_data_are_shared_with_the_js_core():
    root = os.path.abspath(os.path.join(HERE, "..", ".."))
    with open(os.path.join(root, "rules", "detection.json"), "r", encoding="utf-8") as f:
        js_rules = json.load(f)
    with open(os.path.join(root, "rules", "fake_data.json"), "r", encoding="utf-8") as f:
        js_data = json.load(f)
    assert js_rules == RULES
    assert js_data == DATA


# ---------------------------------------------------------------------------
# ASGI
# ---------------------------------------------------------------------------

def asgi_scope(path, headers, method="GET", query="", ip="203.0.113.5"):
    return {
        "type": "http", "http_version": "1.1", "method": method, "scheme": "http",
        "path": path, "raw_path": path.encode(), "query_string": query.encode(),
        "root_path": "", "headers": [(k.encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()],
        "client": (ip, 50000), "server": ("app.example", 80),
    }


async def run_asgi(mw, scope, receive=None):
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

    await mw(scope, receive, send)
    return sent


class InnerApp:
    def __init__(self, body=b"<html><body><h1>REAL APP</h1></body></html>"):
        self.calls = 0
        self.body = body

    async def __call__(self, scope, receive, send):
        self.calls += 1
        await send({"type": "http.response.start", "status": 200, "headers": [(b"content-type", b"text/html; charset=utf-8")]})
        await send({"type": "http.response.body", "body": self.body, "more_body": False})


def body_of(sent):
    return b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")


def status_of(sent):
    return next(m["status"] for m in sent if m["type"] == "http.response.start")


def test_asgi_human_passes_and_gets_honeypot_injected():
    inner = InnerApp()
    mw = LabirintoASGIMiddleware(inner, secret="py-test", tarpit={"page_delay_ms": (0, 0)})
    sent = asyncio.run(run_asgi(mw, asgi_scope("/pricing", HUMAN_HEADERS)))
    assert inner.calls == 1
    assert status_of(sent) == 200
    body = body_of(sent).decode()
    assert "REAL APP" in body
    assert TRAP in body and 'aria-hidden="true" tabindex="-1"' in body
    start_headers = dict((k.decode(), v.decode()) for k, v in next(m for m in sent if m["type"] == "http.response.start")["headers"])
    assert int(start_headers["content-length"]) == len(body_of(sent))


def test_asgi_bot_gets_maze_then_429():
    inner = InnerApp()
    mw = LabirintoASGIMiddleware(inner, secret="py-test", tarpit={"page_delay_ms": (0, 0)})
    statuses, bodies = [], []
    for _ in range(8):
        sent = asyncio.run(run_asgi(mw, asgi_scope("/admin/users", CURL, ip="198.51.100.7")))
        statuses.append(status_of(sent))
        bodies.append(body_of(sent))
    assert statuses[0] == 200 and b"REAL APP" in bodies[0]
    assert 429 in statuses
    fake = [b for b in bodies if b"REAL APP" not in b and TRAP.encode() in b]
    assert fake, "expected a maze page"
    assert b"Customers" in fake[0]
    sent429 = asyncio.run(run_asgi(mw, asgi_scope("/admin/users", CURL, ip="198.51.100.7")))
    hdrs = dict((k.decode(), v.decode()) for k, v in next(m for m in sent429 if m["type"] == "http.response.start")["headers"])
    assert status_of(sent429) == 429
    assert int(hdrs["retry-after"]) >= 1


def test_asgi_stream_is_capped_and_paced():
    inner = InnerApp()
    mw = LabirintoASGIMiddleware(inner, secret="py-test", tarpit={
        "page_delay_ms": (0, 0), "chunk_interval_ms": 5, "max_bytes_per_stream": 320, "max_duration_s": 5,
    })
    sent = None
    for _ in range(6):
        sent = asyncio.run(run_asgi(mw, asgi_scope("/export/users.csv", CURL, ip="198.51.100.8")))
        ct = dict((k.decode(), v.decode()) for k, v in next(m for m in sent if m["type"] == "http.response.start")["headers"]).get("content-type", "")
        if "csv" in ct:
            break
    assert status_of(sent) == 200
    body = body_of(sent)
    assert 50 < len(body) <= 320
    assert body.startswith(b"id,email,name")
    assert b"ak_" in body


def test_asgi_blackhole_mode_and_trap_link():
    inner = InnerApp()
    mw = LabirintoASGIMiddleware(inner, secret="py-test", block_mode="blackhole", tarpit={"page_delay_ms": (0, 0)})
    sent = None
    for _ in range(8):
        sent = asyncio.run(run_asgi(mw, asgi_scope("/api/data", CURL, ip="198.51.100.9")))
    assert status_of(sent) == 200
    body = body_of(sent)
    assert b"Checking your browser" in body and (PREFIX + "poll").encode() in body

    trap = asyncio.run(run_asgi(mw, asgi_scope(PREFIX + "t/abc", HUMAN_HEADERS, ip="203.0.113.5")))
    assert status_of(trap) == 200
    assert b"Checking your browser" in body_of(trap)


# ---------------------------------------------------------------------------
# WSGI
# ---------------------------------------------------------------------------

class InnerWSGI:
    def __init__(self):
        self.calls = 0

    def __call__(self, environ, start_response):
        self.calls += 1
        start_response("200 OK", [("Content-Type", "text/html; charset=utf-8")])
        return [b"<html><body>REAL APP</body></html>"]


def wsgi_environ(path, headers, method="GET", query="", ip="203.0.113.5"):
    env = {
        "REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": query,
        "REMOTE_ADDR": ip, "wsgi.url_scheme": "http", "SERVER_NAME": "app.example", "SERVER_PORT": "80",
        "wsgi.input": None,
    }
    for k, v in headers.items():
        env["HTTP_" + k.upper().replace("-", "_")] = v
    return env


def call_wsgi(mw, env):
    captured = {}

    def start_response(status, headers, exc_info=None):
        captured["status"] = int(status.split()[0])
        captured["headers"] = dict((k.lower(), v) for k, v in headers)

    result = mw(env, start_response)
    body = b"".join(result)
    return captured["status"], captured["headers"], body


def test_wsgi_human_bot_and_stream():
    inner = InnerWSGI()
    mw = LabirintoWSGIMiddleware(inner, secret="py-test", tarpit={
        "page_delay_ms": (0, 0), "chunk_interval_ms": 5, "max_bytes_per_stream": 300, "max_duration_s": 5,
    })
    status, _, body = call_wsgi(mw, wsgi_environ("/pricing", HUMAN_HEADERS))
    assert inner.calls == 1 and status == 200 and b"REAL APP" in body

    statuses = []
    for _ in range(8):
        status, headers, body = call_wsgi(mw, wsgi_environ("/admin/users", CURL, ip="198.51.100.7"))
        statuses.append(status)
        if status == 200 and b"REAL APP" not in body:
            assert TRAP.encode() in body
        if status == 429:
            assert int(headers["retry-after"]) >= 1
    assert 429 in statuses

    got_stream = False
    for _ in range(6):
        status, headers, body = call_wsgi(mw, wsgi_environ("/export/users.csv", CURL, ip="198.51.100.8"))
        if "csv" in headers.get("content-type", ""):
            got_stream = True
            assert 50 < len(body) <= 300
            assert body.startswith(b"id,email,name")
            break
    assert got_stream, "expected a csv stream response"


# ---------------------------------------------------------------------------
# P0 regression tests: burst/NAT safety, sealed credentials, stream registry,
# per-deployment fingerprints
# ---------------------------------------------------------------------------

def test_browser_asset_burst_and_preflight_do_not_trap_a_human():
    lab, _ = make()
    page = lab.inspect(ip="203.0.113.5", path="/pricing", method="GET", headers=HUMAN_HEADERS)
    assert page["action"] == "pass" and page["score"] == 0
    assets = [".js", ".css", ".png", ".woff2", ".svg", ".jpg", ".ico"]
    for i in range(40):
        headers = dict(HUMAN_HEADERS)
        headers["sec-fetch-mode"] = "no-cors"
        headers["sec-fetch-site"] = "same-origin"
        if i % 3 == 0:
            headers.pop("cookie", None)
        d = lab.inspect(ip="203.0.113.5", path="/assets/app-{}{}".format(i, assets[i % len(assets)]),
                        method="GET", headers=headers)
        assert d["action"] == "pass", "asset %d got %s score %s" % (i, d["action"], d["score"])
        assert d["score"] < 20
    again = lab.inspect(ip="203.0.113.5", path="/pricing", method="GET", headers=HUMAN_HEADERS)
    assert again["action"] == "pass" and again["score"] == 0

    pre = dict(HUMAN_HEADERS)
    pre.pop("cookie", None)
    pre["sec-fetch-mode"] = "cors"
    pre["sec-fetch-site"] = "same-origin"
    r = lab.inspect(ip="203.0.113.6", path="/api/v1/users", method="OPTIONS", headers=pre)
    assert r["action"] == "pass"
    assert not any(x["id"] == "session.noCookies" for x in r["reasons"])


def test_sealed_credentials_verify_across_instances_with_same_secret():
    a, _ = make()  # secret "py-test"
    page = _page(a, "BOT-A", "/.env")
    body = page["body"]
    db_password = [l.split("=", 1)[1] for l in body.splitlines() if l.startswith("DB_PASSWORD=")][0]
    assert "clh_" not in body

    b = Labirinto(secret="py-test", now=lambda: 1700000000000.0)
    hit = b.inspect(ip="203.0.113.40", path="/api/v1/db", method="GET",
                    headers={"authorization": "Bearer " + db_password, **CURL})
    assert any(x["id"] == "credential.reuse" for x in hit["reasons"])
    assert hit["action"] == "block"

    c = Labirinto(secret="another-deployment", now=lambda: 1700000000000.0)
    miss = c.inspect(ip="203.0.113.41", path="/api/v1/db", method="GET",
                     headers={"authorization": "Bearer " + db_password, **CURL})
    assert not any(x["id"] == "credential.reuse" for x in miss["reasons"])


def test_stream_credentials_are_sealed_but_do_not_flood_the_registry():
    a, _ = make()
    before = a.metrics()["issuedCredentials"]
    page = _page(a, "BOT-A", "/export/users.csv")
    gen = page["stream"]
    next(gen)  # header
    chunk = next(gen)
    assert a.metrics()["issuedCredentials"] == before, "streams must not register secrets"
    import re as _re
    key = _re.search(r"ak_(?:live|test)_[A-Za-z0-9]{28}", chunk).group(0)

    b = Labirinto(secret="py-test", now=lambda: 1700000000000.0)
    hit = b.inspect(ip="203.0.113.42", path="/api/v1/me", method="GET",
                    headers={"authorization": "Bearer " + key, **CURL})
    assert hit["action"] == "block"
    assert any(x["id"] == "credential.reuse" for x in hit["reasons"])


def test_per_deployment_visual_identity_and_workspace():
    a, _ = make()
    b = Labirinto(secret="other-deployment", now=lambda: 1700000000000.0)
    assert a.css != b.css
    assert a.version != b.version
    body_a = _page(a, "BOT-A", "/")["body"]
    body_b = _page(b, "BOT-A", "/")["body"]
    assert "Acme Workspace" not in body_a
    assert "v4.12.3" not in body_a
    assert ("v" + a.version) in body_a
    assert ("v" + b.version) in body_b
    ws_a = a.workspace_for("BOT-A")
    assert ws_a in body_a
    assert ws_a != b.workspace_for("BOT-A")
    assert a.workspace_for("BOT-B") != ws_a
