"""Functional tests for integrations/nginx/cyber-labirinto.lua.

Runs the real Lua script on an embedded Lua runtime (lupa) with a mocked
`ngx` API: request variables, response headers, shared dict, print/flush/exit.
Skipped when lupa is not installed (CI installs it).
"""
import json
import os

import pytest

lupa = pytest.importorskip("lupa")

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
LUA_DIR = os.path.join(ROOT, "integrations", "nginx")
LUA_FILE = os.path.join(LUA_DIR, "cyber-labirinto.lua")

HUMAN = {
    "http_user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "http_accept_language": "it-IT,it;q=0.9",
    "http_accept": "text/html,application/xhtml+xml,*/*;q=0.8",
    "http_accept_encoding": "gzip, deflate, br",
    "http_sec_fetch_mode": "navigate",
    "http_sec_fetch_site": "none",
    "http_cookie": "session=abc",
}
CURL = {"http_user_agent": "curl/8.5.0", "http_accept": "*/*"}

MOCK_NGX = """
_printed = {}
_exit = nil
_now = 1700000000
ngx = {
  var = {},
  header = {},
  status = 200,
  HTTP_OK = 200,
  print = function(s) _printed[#_printed + 1] = tostring(s) end,
  say = function(s) _printed[#_printed + 1] = tostring(s) .. '\\n' end,
  flush = function() end,
  sleep = function() end,
  exit = function(code) _exit = code; return code end,
  now = function() return _now end,
  shared = { cyber_labirinto = {
    _s = {},
    get = function(self, k) return self._s[k] end,
    set = function(self, k, v, ttl) self._s[k] = v; return true end,
    incr = function(self, k, d, init, ttl)
      local v = (self._s[k] or init) + d
      self._s[k] = v
      return v
    end,
  } },
}
function _reset(now)
  _printed = {}
  _exit = nil
  if now then _now = now end
  ngx.var = {}
  ngx.header = {}
  ngx.status = 200
end
function _setreq(t)
  for k, v in pairs(t) do ngx.var[k] = v end
end
"""


@pytest.fixture
def lua():
    if not os.path.exists(LUA_FILE):
        pytest.skip("lua integration file missing")
    rt = lupa.LuaRuntime(unpack_returned_tuples=True)
    rt.execute("package.path = " + json.dumps(LUA_DIR + "/?.lua;") + " .. package.path")
    rt.execute(MOCK_NGX)
    mod = rt.execute("local m = require('cyber-labirinto'); _mod = m; m.init({ preset = 'balanced' }); return m")
    return rt, mod, rt.globals()


def run_access(rt, mod, g, req, now=1700000000):
    g._reset(now)
    var = g.ngx.var
    for k, v in req.items():
        var[k] = v
    ret = mod.access()
    printed = "".join(g._printed.values())
    return {
        "ret": ret,
        "exit": g._exit,
        "status": g.ngx.status,
        "headers": {str(k).lower(): v for k, v in g.ngx.header.items()},
        "body": printed,
    }


def test_lua_human_is_allowed(lua):
    rt, mod, g = lua
    req = dict(HUMAN)
    req["uri"] = "/pricing"
    req["remote_addr"] = "203.0.113.5"
    res = run_access(rt, mod, g, req)
    assert res["exit"] is None
    assert res["body"] == ""


def test_lua_good_bot_is_allowed_but_probe_is_tarpitted(lua):
    rt, mod, g = lua
    req = dict(HUMAN)
    req["http_user_agent"] = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
    req["uri"] = "/blog"
    req["remote_addr"] = "203.0.113.6"
    assert run_access(rt, mod, g, req)["exit"] is None

    req2 = dict(req)
    req2["uri"] = "/.env"
    req2["remote_addr"] = "203.0.113.7"
    res = run_access(rt, mod, g, req2)
    assert res["exit"] == 200
    assert res["status"] == 200
    assert "Checking your browser" in res["body"]
    assert res["headers"]["content-type"] == "text/html; charset=utf-8"
    assert res["headers"]["x-robots-tag"].startswith("noindex")


def test_lua_curl_probe_and_trap_and_credentials(lua):
    rt, mod, g = lua
    # single curl request stays under threshold
    req = dict(CURL)
    req["uri"] = "/api/data"
    req["remote_addr"] = "198.51.100.7"
    assert run_access(rt, mod, g, req)["exit"] is None

    # curl + /.env probe -> tarpit
    probe = dict(req)
    probe["uri"] = "/.env"
    probe["remote_addr"] = "198.51.100.8"
    res = run_access(rt, mod, g, probe)
    assert res["exit"] == 200 and "Checking your browser" in res["body"]

    # human UA requesting the trap namespace -> tarpit (honeytoken 80)
    trap = dict(HUMAN)
    trap["uri"] = "/__cl/t/abcDEF123456"
    trap["remote_addr"] = "203.0.113.8"
    res = run_access(rt, mod, g, trap)
    assert res["exit"] == 200 and "Checking your browser" in res["body"]

    # honeytoken credential in cookie -> tarpit (150)
    cred = dict(HUMAN)
    cred["uri"] = "/api/me"
    cred["http_cookie"] = "key=clh_live_abcdef123456"
    cred["remote_addr"] = "203.0.113.9"
    res = run_access(rt, mod, g, cred)
    assert res["exit"] == 200 and "Checking your browser" in res["body"]


def test_lua_ai_crawler_is_flagged(lua):
    rt, mod, g = lua
    req = {
        "uri": "/blog",
        "remote_addr": "198.51.100.20",
        "http_user_agent": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
        "http_accept": "*/*",
    }
    res = run_access(rt, mod, g, req)
    # AI crawler 25 + missing headers/cookie -> above tarpit threshold
    assert res["exit"] == 200 and "Checking your browser" in res["body"]


def test_lua_repeated_hits_are_blocked_with_retry_after(lua):
    rt, mod, g = lua
    base = {"uri": "/__cl/t/xyz", "remote_addr": "198.51.100.30", "http_user_agent": "curl/8.5.0", "http_accept": "*/*"}
    results = []
    for i in range(3):
        results.append(run_access(rt, mod, g, base, now=1700000000 + i))
    assert results[0]["exit"] == 200 and "Checking your browser" in results[0]["body"]
    assert results[1]["exit"] == 200
    assert results[2]["status"] == 429
    assert results[2]["headers"]["retry-after"] == "900"
    assert "Too Many Requests" in results[2]["body"]

    # still blocked inside the window, released after it
    blocked = run_access(rt, mod, g, base, now=1700000000 + 60)
    assert blocked["status"] == 429
    later = run_access(rt, mod, g, base, now=1700000002 + 901)
    assert later["status"] == 200 and later["exit"] == 200
