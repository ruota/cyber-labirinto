"""Core engine for the Python adapter: detection, scoring, policy, bounded store,
honeytoken registry. Mirrors the JavaScript core and shares rules.json /
fake_data.json with it."""
import os
import re
import time
from collections import OrderedDict
from urllib.parse import unquote

from .hash import token, verify_tag
from .labyrinth import RULES, ACCENTS, FakeGen, build_css, cursor_page, extract_cursor, render, stream_chunks

VERSION = "0.1.0"

BROWSER_UA = re.compile(r"Mozilla/\d")
CRED_RE = re.compile(r"(?:^|[^A-Za-z0-9])clh_[A-Za-z0-9_]{6,}")
GOOD_BOT_STRONG_PATH = 30
CAND_RE = re.compile(r"[A-Za-z0-9_\-+/=.~]{12,160}")
SECRET_TTL_MS = 86400000
SECRET_MAX = 100000
STATIC_RE = re.compile(r"\.(?:js|mjs|css|map|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|eot|otf|mp4|webm|mp3|ogg|wav|pdf|wasm|zip|gz|br)$", re.I)


def _fnv1a(s):
    h = 0x811C9DC5
    for ch in s:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


class Detector:
    def __init__(self):
        self.ua = [(r["id"], r["weight"], re.compile(r["re"])) for r in RULES["uaPatterns"]]
        self.paths = [(r["id"], r["weight"], re.compile(r["re"])) for r in RULES["pathPatterns"]]
        self.good_bots = re.compile(RULES["goodBots"])
        self.w = RULES["weights"]

    def inspect(self, path, query, headers, ua, rec, trap_prefix, allow_verified_bots, verify_bot,
                subresource=False, preflight=False):
        w = self.w
        reasons = []
        delta = 0

        def add(rid, weight):
            nonlocal delta
            if weight > 0:
                reasons.append({"id": rid, "weight": weight})
                delta += weight

        h = headers or {}
        cred_scan = "{}?{}\x00{}\x00{}\x00{}\x00{}".format(
            path, query, h.get("authorization", ""), h.get("cookie", ""),
            h.get("x-api-key", ""), h.get("referer", ""),
        )
        if CRED_RE.search(cred_scan):
            return {"delta": w["credentialReuse"], "reasons": [{"id": "credential.reuse", "weight": w["credentialReuse"]}], "hard": True}

        if path.startswith(trap_prefix):
            return {"delta": w["honeytoken"], "reasons": [{"id": "honeytoken.trap", "weight": w["honeytoken"]}], "hard": True}

        path_max = 0
        path_matches = 0
        path_id = None
        for rid, weight, rx in self.paths:
            if rx.search(path):
                path_matches += 1
                if weight > path_max:
                    path_max = weight
                    path_id = rid
        if path_max > 0:
            add(path_id, path_max)
            if path_matches > 1:
                add("path.multi", w.get("pathSecondMatch", 5))

        if allow_verified_bots and ua and self.good_bots.search(ua):
            verdict = None
            if callable(verify_bot):
                try:
                    verdict = verify_bot({"path": path, "query": query, "headers": headers, "ua": ua})
                except Exception:
                    verdict = None
            if verdict is not False:
                if path_max >= GOOD_BOT_STRONG_PATH:
                    add("ua.fakeGoodBot", w["fakeGoodBot"])
                else:
                    return {"delta": 0, "reasons": [], "hard": False, "good_bot": True}
            else:
                add("ua.fakeGoodBot", w["fakeGoodBot"])

        if not ua:
            add("ua.missing", w["uaMissing"])
        else:
            ua_max = 0
            ua_id = None
            for rid, weight, rx in self.ua:
                if weight > ua_max and rx.search(ua):
                    ua_max = weight
                    ua_id = rid
            if ua_max > 0:
                add(ua_id, ua_max)

            if BROWSER_UA.search(ua):
                accept = h.get("accept", "")
                if not h.get("accept-language"):
                    add("header.noAcceptLanguage", w["browserNoAcceptLanguage"])
                if (not accept) or accept.strip() == "*/*" or ("text/html" not in accept and "application/json" not in accept):
                    add("header.acceptStar", w["browserAcceptStar"])
                if not h.get("sec-fetch-mode") and not h.get("sec-fetch-site"):
                    add("header.noSecFetch", w["browserNoSecFetch"])
                if not h.get("accept-encoding"):
                    add("header.noAcceptEncoding", w["browserNoAcceptEncoding"])

        if not h.get("cookie") and not subresource and not preflight:
            add("session.noCookies", w["noCookies"])

        vel = w["velocity"]
        window = rec["window"]
        if window["count"] > vel["free"]:
            extra = window["count"] - vel["free"]
            add("behavior.velocity", min(vel["max"], extra * vel["perExtra"]))

        times = rec["times"]
        reg = w["regularity"]
        if len(times) >= reg["minSamples"] + 1:
            n = min(len(times), 8)
            gaps = [times[i] - times[i - 1] for i in range(len(times) - n + 1, len(times))]
            k = len(gaps)
            mean = sum(gaps) / k
            if mean > 0:
                var = max(0.0, sum(g * g for g in gaps) / k - mean * mean)
                if (var ** 0.5) / mean < reg["cvBelow"]:
                    add("behavior.regularTiming", reg["weight"])

        nf = w["notFound"]
        if rec["total"] >= nf["minSamples"] and rec["notFound"] / rec["total"] > nf["ratioAbove"]:
            add("behavior.notFoundRate", nf["weight"])

        pd = w["pathDiversity"]
        if len(rec["paths"]) >= pd["window"] and len(set(rec["paths"])) > pd["distinctAbove"]:
            add("behavior.pathDiversity", pd["weight"])

        return {"delta": delta, "reasons": reasons, "hard": False}


class Labirinto:
    def __init__(self, preset="balanced", mode="enforce", block_mode="deny", secret=None, thresholds=None,
                 tarpit=None, allow_verified_bots=True, verify_bot=None, allow=None, max_entries=50000,
                 ttl_ms=3600000, trap_prefix=None, now=None, inject_honeypots=True, on_event=None):
        if preset not in RULES["presets"]:
            raise ValueError("unknown preset: {!r}".format(preset))
        if mode not in ("enforce", "monitor", "off"):
            raise ValueError("invalid mode: {!r}".format(mode))
        if block_mode not in ("deny", "blackhole", "tarpit"):
            raise ValueError("invalid blockMode: {!r}".format(block_mode))
        self.thresholds = dict(RULES["presets"][preset])
        self.thresholds.update(thresholds or {})
        self.mode = mode
        self.block_mode = block_mode
        self.secret = secret or os.urandom(16).hex()
        self.trap_prefix = trap_prefix or ("/_" + token(self.secret, "trapPrefix")[:5] + "/")
        vr = FakeGen(self.secret + "|variant")
        pair = vr.pick(ACCENTS)
        self.css = build_css(pair[0], pair[1])
        self.version = "{}.{}.{}".format(vr.int(2, 9), vr.int(0, 19), vr.int(0, 39))
        self.tarpit = {
            "max_bytes_per_stream": 2000,
            "max_duration_s": 600,
            "chunk_interval_ms": 200,
            "page_delay_ms": (120, 650),
            "pacing_jitter": 0.3,
        }
        self.tarpit.update(tarpit or {})
        self.allow_verified_bots = allow_verified_bots
        self.verify_bot = verify_bot
        self.allow = allow
        self.max_entries = max_entries
        self.ttl_ms = ttl_ms
        self._now = now or (lambda: time.time() * 1000.0)
        self.inject_honeypots = inject_honeypots
        self.on_event = on_event
        self.detector = Detector()
        self.evictions = 0
        self._store = OrderedDict()
        self._secrets = OrderedDict()
        self._brands = {}
        self.counters = {
            "requests": 0, "pass": 0, "monitor": 0, "tarpit": 0, "block": 0,
            "allowlisted": 0, "honeytokens": 0, "probes": 0,
            "shadowTarpit": 0, "shadowBlock": 0, "events": 0,
        }

    # ---- bounded LRU + TTL store ----
    def _get(self, bot_id, now):
        item = self._store.get(bot_id)
        if item is None:
            return None
        rec, expires = item
        if expires <= now:
            del self._store[bot_id]
            return None
        self._store.move_to_end(bot_id)
        return rec

    def _put(self, bot_id, rec, now):
        self._store[bot_id] = (rec, now + self.ttl_ms)
        self._store.move_to_end(bot_id)
        while len(self._store) > self.max_entries:
            self._store.popitem(last=False)
            self.evictions += 1

    def _new_record(self, now):
        return {
            "score": 0.0, "lastScoreAt": now, "firstSeen": now, "lastSeen": now,
            "requests": 0, "window": {"start": now, "count": 0}, "times": [], "paths": [],
            "notFound": 0, "total": 0, "offenses": 0, "blockedUntil": 0,
            "lastEventAt": 0, "lastEventAction": "", "maze": {},
        }

    # ---- honeytoken registry (realistic-looking credentials issued by the maze) ----
    def register_secret(self, value):
        if not isinstance(value, str) or len(value) < 12:
            return
        now = self._now()
        key = token(self.secret, "cred", value)
        self._secrets[key] = now + SECRET_TTL_MS
        self._secrets.move_to_end(key)
        while len(self._secrets) > SECRET_MAX:
            self._secrets.popitem(last=False)

    def find_issued(self, path, query, headers):
        candidates = []

        def push(value):
            if not isinstance(value, str):
                return
            t = value.strip()
            if 12 <= len(t) <= 200:
                candidates.append(t)

        auth = headers.get("authorization", "")
        if auth:
            push(auth)
            if " " in auth:
                push(auth.split(" ", 1)[1])
        push(headers.get("x-api-key", ""))
        for part in headers.get("cookie", "").split(";"):
            if "=" in part:
                push(part.split("=", 1)[1])
        for part in (query or "").split("&"):
            if "=" in part:
                raw = part.split("=", 1)[1]
                push(unquote(raw))
                push(raw)
        for seg in (path or "").split("/"):
            push(seg)
        now = self._now()
        has_registry = len(self._secrets) > 0
        for i, cand in enumerate(candidates):
            if i >= 40:
                break
            if has_registry:
                key = token(self.secret, "cred", cand)
                exp = self._secrets.get(key)
                if exp is not None:
                    if exp > now:
                        return True
                    del self._secrets[key]
            # Stateless: sealed credentials are verifiable by any instance
            # sharing the deployment secret.
            if verify_tag(self.secret, cand):
                return True
        return False

    def brand_for(self, bot_id):
        from .labyrinth import FakeGen
        if bot_id not in self._brands:
            if len(self._brands) > 5000:
                self._brands.clear()
            self._brands[bot_id] = FakeGen(self.secret + "|brand|" + bot_id).brand()
        return self._brands[bot_id]

    def workspace_for(self, bot_id):
        return FakeGen(self.secret + "|ws|" + bot_id).brand() + " HQ"

    def domain_for(self, bot_id):
        b = re.sub(r"[^a-z0-9]", "", self.brand_for(bot_id).lower())
        return b + ".io"

    def snippet(self, bot_id, path=""):
        from .labyrinth import honeypot_snippet
        return honeypot_snippet(self.secret, bot_id, self.trap_prefix, path)

    def bot_id(self, ip, ua):
        return token(self.secret, "bot", ip or "", ua or "")

    def _emit(self, action, bot_id, rec, info, score, reasons):
        if not self.on_event:
            return
        now = self._now()
        if rec["lastEventAction"] == action and now - rec["lastEventAt"] < 5000:
            return
        rec["lastEventAction"] = action
        rec["lastEventAt"] = now
        self.counters["events"] += 1
        event = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now / 1000.0)),
            "event": action, "botId": bot_id, "score": round(score), "reasons": reasons,
            "method": info["method"], "path": info["path"][:200], "ua": (info["ua"] or "")[:160],
        }
        try:
            self.on_event(event)
        except Exception:
            pass

    def inspect(self, ip="", path="/", method="GET", query="", headers=None):
        now = self._now()
        headers = headers or {}
        headers_l = {str(k).lower(): v for k, v in headers.items()}
        ua = headers_l.get("user-agent", "")
        info = {"ip": ip or "", "path": path or "/", "query": query or "",
                "method": (method or "GET").upper(), "headers": headers_l, "ua": ua}
        bot_id = self.bot_id(info["ip"], ua)
        self.counters["requests"] += 1

        if callable(self.allow):
            try:
                if self.allow(info):
                    self.counters["allowlisted"] += 1
                    self.counters["pass"] += 1
                    return {"action": "pass", "bot_id": bot_id, "score": 0, "reasons": [], "allowlisted": True}
            except Exception:
                pass

        if self.mode == "off":
            self.counters["pass"] += 1
            return {"action": "pass", "bot_id": bot_id, "score": 0, "reasons": []}

        rec = self._get(bot_id, now) or self._new_record(now)
        rec["requests"] += 1
        rec["total"] += 1
        rec["lastSeen"] = now
        is_static = info["method"] in ("GET", "HEAD") and bool(STATIC_RE.search(info["path"]))
        preflight = info["method"] == "OPTIONS"
        if not is_static:
            vel = RULES["weights"]["velocity"]
            if now - rec["window"]["start"] > vel["windowMs"]:
                rec["window"] = {"start": now, "count": 0}
            rec["window"]["count"] += 1
            rec["times"].append(now)
            if len(rec["times"]) > 12:
                rec["times"].pop(0)
            rec["paths"].append(_fnv1a(info["path"]))
            if len(rec["paths"]) > 20:
                rec["paths"].pop(0)

        if rec["blockedUntil"] > now:
            self.counters["block"] += 1
            self._put(bot_id, rec, now)
            self._emit("block", bot_id, rec, info, rec["score"], [])
            return self._block_result(bot_id, rec, info, rec["score"], [], now)

        if self.find_issued(info["path"], info["query"], headers_l):
            w = RULES["weights"]["credentialReuse"]
            res = {"delta": w, "reasons": [{"id": "credential.reuse", "weight": w}], "hard": True}
        else:
            res = self.detector.inspect(info["path"], info["query"], headers_l, ua, rec,
                                        self.trap_prefix, self.allow_verified_bots, self.verify_bot,
                                        subresource=is_static, preflight=preflight)
        if res["hard"]:
            self.counters["honeytokens"] += 1
        if any(r["id"].startswith("path.") and r["weight"] >= 30 for r in res["reasons"]):
            self.counters["probes"] += 1

        dt = max(0.0, now - rec["lastScoreAt"])
        decayed = rec["score"] * (2.0 ** (-dt / self.thresholds["halfLifeMs"]))
        rec["score"] = min(500.0, decayed + res["delta"])
        rec["lastScoreAt"] = now
        score = rec["score"]
        t = self.thresholds
        shadow = self.mode == "monitor"
        would_be = None

        if score >= t["block"]:
            if shadow:
                would_be = "block"
                action = "monitor"
            else:
                rec["offenses"] += 1
                duration = min(t["blockBaseMs"] * (2 ** (rec["offenses"] - 1)), t["blockMaxMs"])
                rec["blockedUntil"] = now + duration
                action = "block"
        elif score >= t["tarpit"]:
            action = "tarpit"
            if shadow:
                would_be = "tarpit"
                action = "monitor"
        elif score >= t["suspect"]:
            action = "monitor"
            if shadow:
                would_be = "monitor"
        else:
            action = "pass"

        if action == "block":
            self.counters["block"] += 1
            rec["lastEventAt"] = 0
            self._emit("block", bot_id, rec, info, score, res["reasons"])
            self._put(bot_id, rec, now)
            return self._block_result(bot_id, rec, info, score, res["reasons"], now)

        if action == "tarpit":
            self.counters["tarpit"] += 1
            self._emit("tarpit", bot_id, rec, info, score, res["reasons"])
            self._put(bot_id, rec, now)
            page = self._render_page(bot_id, info, rec)
            return {"action": "tarpit", "bot_id": bot_id, "score": score, "reasons": res["reasons"], "page": page}

        if shadow and would_be == "tarpit":
            self.counters["shadowTarpit"] += 1
        if shadow and would_be == "block":
            self.counters["shadowBlock"] += 1

        self._put(bot_id, rec, now)
        if action == "monitor":
            self.counters["monitor"] += 1
            if score >= t["suspect"]:
                self._emit("monitor", bot_id, rec, info, score, res["reasons"])
            return {"action": "monitor", "bot_id": bot_id, "score": score, "reasons": res["reasons"],
                    "shadowWouldBe": would_be, "inject": self.inject_honeypots}

        self.counters["pass"] += 1
        return {"action": "pass", "bot_id": bot_id, "score": score, "reasons": res["reasons"],
                "goodBot": res.get("good_bot", False), "inject": self.inject_honeypots}

    def _render_page(self, bot_id, info, rec):
        raw_cursor = extract_cursor(info.get("query", ""))
        n = cursor_page(raw_cursor)
        seed = "{}|{}|{}|{}".format(self.secret, bot_id, info["path"], raw_cursor or "root")
        next_cursor = "{}.{}".format(n + 1, token(self.secret, bot_id, "cursor", info["path"], n + 1))
        page = render(info["path"], info["method"], info.get("query", ""), self.brand_for(bot_id),
                      domain=self.domain_for(bot_id), seed=seed, state=rec.setdefault("maze", {}),
                      on_secret=self.register_secret, prefix=self.trap_prefix,
                      snippet=self.snippet(bot_id, info["path"]), n=n, next_cursor=next_cursor,
                      meta_seed="{}|{}|meta".format(self.secret, bot_id), secret=self.secret,
                      css=self.css, version=self.version, workspace=self.workspace_for(bot_id))
        kind = page.pop("stream_kind", None)
        if kind:
            # No registration for streams (would flood the registry); values are
            # still sealed and verified statelessly.
            page["stream"] = stream_chunks(kind, seed=seed, secret=self.secret)
        lo, hi = self.tarpit.get("page_delay_ms", (120, 650))
        if hi <= 0:
            page["delay_ms"] = 0
        else:
            import random as _random
            page["delay_ms"] = _random.randint(int(lo), int(hi))
        return page

    def _block_result(self, bot_id, rec, info, score, reasons, now):
        out = {
            "action": "block", "bot_id": bot_id, "score": score, "reasons": reasons,
            "blockUntil": rec["blockedUntil"], "retryAfterSec": max(1, int((rec["blockedUntil"] - now + 999) / 1000)),
            "offense": rec["offenses"] or 1, "mode": self.block_mode,
        }
        if self.block_mode == "blackhole":
            fake = {"path": self.trap_prefix + "check", "method": "GET", "query": ""}
            out["page"] = self._render_page(bot_id, fake, rec)
        elif self.block_mode == "tarpit":
            out["page"] = self._render_page(bot_id, info, rec)
        return out

    def record_response(self, bot_id, status, path=""):
        if status not in (404, 401):
            return
        if path and STATIC_RE.search(path):
            return
        rec = self._get(bot_id, self._now())
        if rec is not None:
            rec["notFound"] += 1

    def metrics(self):
        return {**self.counters, "issuedCredentials": len(self._secrets),
                "store": {"size": len(self._store), "maxEntries": self.max_entries, "evictions": self.evictions}}
