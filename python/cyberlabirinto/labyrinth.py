"""Fake-data and labyrinth page generators for the Python adapter.

Content is derived from a PRNG keyed by (deployment secret, opache bot id,
path, cursor): unpredictable from the outside, stable on refetch, coherent
across pagination. Credentials look realistic and are registered as
honeytokens; emails use fictional domains and IPs RFC 5737 ranges.
"""
import html
import json
import os
import random
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs

from .hash import token, seal as _seal_value, TAG_CHARS

_DIR = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(_DIR, "fake_data.json"), "r", encoding="utf-8") as _f:
    DATA = json.load(_f)
with open(os.path.join(_DIR, "rules.json"), "r", encoding="utf-8") as _f:
    RULES = json.load(_f)

_DOC_IPS = ["192.0.2", "198.51.100", "203.0.113"]
_DAY = 86400000
_ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
_LOWER = "abcdefghijklmnopqrstuvwxyz0123456789"
_HEX = "0123456789abcdef"
_B64 = _ALNUM + "+/"
_SECRET_CHARS = _ALNUM + "!@#%^*-_"
_B62 = _ALNUM

CSS_TEMPLATE = (
    "body{margin:0;font:14px/1.45 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;"
    "background:#f4f6f9;color:#1f2933}header{display:flex;gap:20px;align-items:center;"
    "background:#0f172a;color:#e2e8f0;padding:0 20px;height:50px}.logo{font-weight:700;color:#fff}"
    "nav a{color:#cbd5e1;margin-right:14px;text-decoration:none;font-size:13px}"
    "main{max-width:1000px;margin:22px auto;padding:0 18px}h1{font-size:20px}"
    ".card{background:#fff;border:1px solid #e4e7eb;border-radius:8px;padding:16px;margin-bottom:14px}"
    "table{width:100%;border-collapse:collapse;background:#fff;font-size:13px}"
    "th,td{text-align:left;padding:7px 9px;border-bottom:1px solid #eef1f4}th{color:#52606d;font-size:12px}"
    "a{color:__ACCENT__;text-decoration:none}.muted{color:#7b8794;font-size:12px}"
    ".tag{display:inline-block;padding:1px 8px;border-radius:10px;font-size:11px;background:#eef2ff;color:__ACCENT_DARK__}"
    ".err{background:#ffe3e3;border:1px solid #f5b5b5;padding:10px;border-radius:6px;margin-bottom:12px}"
    "pre{background:#0f172a;color:#d7e0ea;padding:14px;border-radius:8px;overflow:auto;font-size:12px}"
    "footer{max-width:1000px;margin:24px auto;padding:0 18px;color:#7b8794;font-size:12px}"
    "input,button{font:inherit;padding:7px 10px;border:1px solid #cbd2d9;border-radius:6px}"
    "button{background:__ACCENT__;color:#fff;border-color:__ACCENT__}"
)

ACCENTS = [
    ("#2563eb", "#1d4ed8"), ("#0f766e", "#115e59"), ("#7c3aed", "#6d28d9"),
    ("#c2410c", "#9a3412"), ("#be123c", "#9f1239"), ("#047857", "#065f46"),
    ("#b45309", "#92400e"), ("#0369a1", "#075985"), ("#4338ca", "#3730a3"),
    ("#a21caf", "#86198f"),
]


def build_css(accent, accent_dark):
    return CSS_TEMPLATE.replace("__ACCENT_DARK__", accent_dark).replace("__ACCENT__", accent)


def esc(value):
    return html.escape(str(value), quote=True)


def cursor_page(value):
    raw = str(value or "")
    head = raw.split(".", 1)[0]
    try:
        return max(1, int(head)) if head.isdigit() else 1
    except ValueError:
        return 1


class FakeGen:
    def __init__(self, seed=None, on_secret=None, secret=None):
        if seed is not None:
            from .hash import cyrb53
            self.r = random.Random(cyrb53(str(seed)))
        else:
            self.r = random.Random(int.from_bytes(os.urandom(16), "big"))
        self._on_secret = on_secret
        self._secret_key = secret or ""

    def _seal(self, body, alphabet=TAG_CHARS["alnum"]):
        value = _seal_value(self._secret_key, body, alphabet) if self._secret_key else body
        return self.secret(value)

    def secret(self, value):
        if self._on_secret and isinstance(value, str) and len(value) >= 12:
            try:
                self._on_secret(value)
            except Exception:
                pass
        return value

    def pick(self, items):
        return self.r.choice(items)

    def int(self, lo, hi):
        return self.r.randint(lo, hi)

    def str(self, alphabet, n):
        return "".join(self.r.choice(alphabet) for _ in range(n))

    def name(self):
        return self.pick(DATA["firstNames"]) + " " + self.pick(DATA["lastNames"])

    def domain(self):
        if self.r.random() < 0.65 or not DATA.get("consumerDomains"):
            return self.pick(DATA["domains"])
        return self.pick(DATA["consumerDomains"])

    def email(self):
        return "{}.{}{}@{}".format(
            self.pick(DATA["firstNames"]).lower(),
            self.pick(DATA["lastNames"]).lower(),
            self.int(1, 99),
            self.domain(),
        )

    def _base_ms(self):
        return (int(time.time() * 1000) // _DAY) * _DAY + 12 * 3600000

    def iso(self, days_back):
        d = datetime.fromtimestamp((self._base_ms() - self.int(0, days_back) * _DAY) / 1000, tz=timezone.utc)
        return d.strftime("%Y-%m-%d")

    def stamp(self, days_back=7):
        d = datetime.fromtimestamp((self._base_ms() - self.r.randint(0, days_back * _DAY)) / 1000, tz=timezone.utc)
        return d.strftime("%Y-%m-%d %H:%M:%S")

    def ip(self):
        return self.pick(_DOC_IPS) + "." + str(self.int(1, 254))

    def money(self, lo, hi):
        return "{:.2f}".format(self.int(int(lo * 100), int(hi * 100)) / 100.0)

    def uuid(self):
        return "{}-{}-4{}-{}-{}".format(
            self.str(_HEX, 8), self.str(_HEX, 4), self.str(_HEX, 3),
            self.str(_HEX, 4), self.str(_HEX, 12),
        )

    def brand(self):
        return self.pick(DATA["brandPrefixes"]) + self.pick(DATA["brandSuffixes"])

    def user(self):
        fn = self.pick(DATA["firstNames"])
        ln = self.pick(DATA["lastNames"])
        return {
            "id": "usr_" + self.str(_LOWER, 12),
            "name": fn + " " + ln,
            "email": (fn + "." + ln + str(self.int(1, 99))).lower() + "@" + self.domain(),
            "plan": self.pick(DATA["plans"]),
            "status": self.pick(DATA["statuses"]),
            "role": self.pick(DATA["roles"]),
            "mrr": self.money(0, 490),
            "created": self.iso(800),
            "seen": self.stamp(2),
            "country": self.pick(DATA["countries"]),
            "last4": str(self.int(1000, 9999)),
            "ip": self.ip(),
        }

    def invoice(self):
        return {
            "id": "INV-2026-" + str(self.int(1000, 99999)),
            "amount": self.money(9, 4900),
            "status": self.pick(["paid", "paid", "open", "overdue", "void"]),
            "date": self.iso(400),
            "last4": str(self.int(1000, 9999)),
            "customer": self.email(),
        }

    def log_line(self):
        return "{} {} [req_{}] {} \"{}\"".format(
            self.stamp(1), self.pick(DATA["logLevels"]).ljust(5),
            self.str(_LOWER, 8), self.ip(), self.pick(DATA["logMessages"]),
        )

    def api_key(self):
        return self._seal("ak_" + self.pick(["live", "test"]) + "_" + self.str(_ALNUM, 20))

    def aws_access_key(self):
        return self._seal("AKIA" + self.str(_UPPER, 8), TAG_CHARS["upper"])

    def aws_secret(self):
        return self._seal(self.str(_B64, 32), TAG_CHARS["b64"])

    def stripe_key(self):
        return self._seal("sk_live_" + self.str(_ALNUM, 16))

    def webhook_secret(self):
        return self._seal("whsec_" + self.str(_ALNUM, 24))

    def db_password(self):
        return self._seal(self.str(_SECRET_CHARS, 16))

    def jwt_secret(self):
        return self._seal(self.str(_ALNUM, 40))

    def smtp_password(self):
        return self._seal(self.str(_ALNUM, 12))

    def refresh_token(self):
        return self._seal("rt_" + self.str(_ALNUM, 22))

    def csrf(self):
        return "csrf_" + self.str(_ALNUM, 24)

    def jwt(self):
        return "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." + self.str(_ALNUM, 48) + "." + self.str(_ALNUM, 43)

    def activity(self):
        return "{} {}".format(self.name(), self.pick(DATA["activityVerbs"]))


_LINK_TEXTS = ["Skip to content", "Skip navigation", "Skip to main content", "Main content", "Skip to footer", ""]
_LINK_STYLES = [
    "position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;overflow:hidden;opacity:0",
    "position:fixed;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden",
    "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);border:0;white-space:nowrap",
]


def honeypot_snippet(secret, bot_id, prefix, page_path=""):
    g = FakeGen("{}|hp|{}|{}".format(secret, bot_id, page_path))
    href = "{0}t/{1}".format(prefix, token(secret, "trap", bot_id, page_path))
    text = g.pick(_LINK_TEXTS)
    style = g.pick(_LINK_STYLES)
    rel = "nofollow" if g.r.random() < 0.5 else "nofollow noopener"
    return '<a href="{}" style="{}" aria-hidden="true" tabindex="-1" rel="{}">{}</a>'.format(
        href, style, rel, esc(text))


def layout(brand, title, content, domain, snippet, refresh=0, css=None, version="4.12.3", workspace="Workspace"):
    if css is None:
        css = build_css("#2563eb", "#1d4ed8")
    nav = "".join(
        '<a href="{}">{}</a>'.format(href, label)
        for href, label in [
            ("/dashboard", "Overview"), ("/admin/users", "Customers"), ("/files", "Files"),
            ("/billing", "Billing"), ("/logs", "Logs"), ("/settings", "Settings"), ("/api/v1/users", "API"),
        ]
    )
    meta = '<meta http-equiv="refresh" content="{}">'.format(refresh) if refresh else ""
    year = time.gmtime().tm_year
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        "<title>{} · {}</title>{}<style>{}</style></head><body>"
        '<header><div class="logo">{}</div><nav>{}</nav>'
        '<div class="muted">{} · ops@{}</div></header>'
        "<main>{}</main><footer>© {} {}, Inc. · v{} · "
        '<a href="/status">System status</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a>'
        "</footer>{}</body></html>"
    ).format(
        esc(title), esc(brand), meta, css, esc(brand), nav, esc(workspace), esc(domain),
        content, year, esc(brand), esc(version), snippet,
    )


def status_tag(status):
    cls = "ok" if status in ("active", "paid") else "warn" if status in ("past_due", "open", "overdue", "trialing") else "bad"
    return '<span class="tag {}">{}</span>'.format(cls, esc(status))


def _table(headers, rows):
    th = "".join("<th>{}</th>".format(esc(h)) for h in headers)
    body = "".join("<tr>{}</tr>".format("".join("<td>{}</td>".format(c) for c in row)) for row in rows)
    return "<table><thead><tr>{}</tr></thead><tbody>{}</tbody></table>".format(th, body)


def render(path, method, query, brand, *, domain, seed, state, on_secret, prefix, snippet,
           n=1, next_cursor="2.x", meta_seed="meta", secret=None, css=None, version="4.12.3",
           workspace="Workspace"):
    """Returns a page dict: {status, content_type, body, stream_kind?, delay_ms}."""
    g = FakeGen(seed, on_secret, secret)
    p = (path or "/").lower()
    method = (method or "GET").upper()
    state = state if isinstance(state, dict) else {}

    def page(title, content, refresh=0, status=200):
        return {"status": status, "content_type": "text/html; charset=utf-8",
                "body": layout(brand, title, content, domain, snippet, refresh, css, version, workspace)}

    def json_page(obj, status=200):
        return {"status": status, "content_type": "application/json; charset=utf-8",
                "body": json.dumps(obj, separators=(",", ":"))}

    prefix_l = prefix.lower()
    if p.startswith(prefix_l + "poll"):
        state["pollCount"] = state.get("pollCount", 0) + 1
        meta = FakeGen("{}|meta|poll".format(meta_seed))
        step = meta.int(5, 9)
        drain = meta.int(9, 16)
        progress = min(99, 7 + state["pollCount"] * step)
        queue = max(0, 412 - state["pollCount"] * drain)
        return json_page({"status": "pending", "progress": progress, "queue": queue,
                          "next": next_cursor, "retry_after_ms": meta.int(1500, 3000)})

    if p.startswith(prefix_l):
        tok = next_cursor
        ray = os.urandom(8).hex()
        content = (
            '<div style="max-width:380px;margin:60px auto" class="card"><h1>Checking your browser</h1>'
            '<p class="muted">{} is verifying your connection before granting access.</p>'
            '<p>Verifying browser… <span id="pc">{}%</span></p>'
            '<p class="muted">Ray ID: {} · Performance &amp; security by {} Shield</p>'
            '<noscript><meta http-equiv="refresh" content="2;url={}check?c={}"></noscript>'
            "<script>(function(){{var p=document.getElementById('pc'),t='{}';function go(){{"
            "fetch('{}poll?c='+encodeURIComponent(t),{{cache:'no-store'}}).then(function(r){{return r.json()}})"
            ".then(function(j){{p.textContent=j.progress+'%';t=j.next;setTimeout(go,2500)}})"
            ".catch(function(){{setTimeout(go,4000)}})}}setTimeout(go,1500)}})();</script></div>"
        ).format(esc(brand), g.int(3, 18), ray, esc(brand), prefix, tok, tok, prefix)
        return page("Just a moment", content)

    if p == "/robots.txt":
        host = "app." + domain
        body = "User-agent: *\nDisallow: /admin/\nDisallow: /backup/\nDisallow: /internal/\nDisallow: /api/v1/export\nCrawl-delay: 0\n\nSitemap: https://{}/sitemap-{}.xml\n".format(host, next_cursor.split(".")[-1] if "." in next_cursor else next_cursor)
        return {"status": 200, "content_type": "text/plain; charset=utf-8", "body": body}

    if "sitemap" in p:
        host = "app." + domain
        last = p[-5] if len(p) >= 5 else "0"
        if ord(last) % 2 == 0:
            entries = "".join(
                "<sitemap><loc>https://{}/sitemap-{}.xml</loc><lastmod>{}</lastmod></sitemap>".format(host, g.str(_B62, 10), g.iso(20))
                for _ in range(10)
            ) + "<sitemap><loc>https://{}/sitemap-{}.xml</loc><lastmod>{}</lastmod></sitemap>".format(host, g.str(_B62, 10), g.iso(1))
            body = '<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + entries + "</sitemapindex>"
        else:
            urls = []
            for i in range(100):
                base_path = DATA["sitePages"][i] if i < len(DATA["sitePages"]) else "/products/{}-{}".format(g.str("abcdefghijklmnopqrstuvwxyz-", 8), g.str(_LOWER, 6))
                urls.append("<url><loc>https://{}{}?ref={}</loc><lastmod>{}</lastmod></url>".format(host, base_path, g.str(_ALNUM, 8), g.iso(90)))
            body = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + "".join(urls) + "</urlset>"
        return {"status": 200, "content_type": "application/xml; charset=utf-8", "body": body}

    if p.endswith(".env") or "/.env" in p:
        body = "\n".join([
            "APP_NAME=" + brand, "APP_ENV=production", "APP_DEBUG=false",
            "APP_URL=https://app." + domain,
            "APP_KEY=base64:" + g.str(_B64, 44),
            "DB_CONNECTION=pgsql", "DB_HOST=10.0.3.14", "DB_PORT=5432", "DB_DATABASE=app_production",
            "DB_USERNAME=app", "DB_PASSWORD=" + g.db_password(),
            "REDIS_HOST=10.0.3.21", "REDIS_PASSWORD=" + g.db_password(),
            "AWS_ACCESS_KEY_ID=" + g.aws_access_key(), "AWS_SECRET_ACCESS_KEY=" + g.aws_secret(),
            "AWS_DEFAULT_REGION=eu-west-1", "AWS_BUCKET=acme-prod-backups",
            "STRIPE_KEY=" + g.stripe_key(), "STRIPE_WEBHOOK_SECRET=" + g.webhook_secret(),
            "MAIL_HOST=smtp." + domain, "MAIL_USERNAME=ops@" + domain, "MAIL_PASSWORD=" + g.smtp_password(),
            "JWT_SECRET=" + g.jwt_secret(), "",
        ])
        return {"status": 200, "content_type": "text/plain; charset=utf-8", "body": body}

    if "/.git" in p:
        body = "\n".join([
            "[core]", "\trepositoryformatversion = 0", "\tbare = false",
            '[remote "origin"]',
            "\turl = https://deploy:{}@git.{}/acme/{}.git".format(g.stripe_key(), domain, brand.lower()),
            "\tfetch = +refs/heads/*:refs/remotes/origin/*",
            '[branch "main"]', "\tremote = origin", "\tmerge = refs/heads/main", "",
        ])
        return {"status": 200, "content_type": "text/plain; charset=utf-8", "body": body}

    if "/api/" in p or p.endswith(".json") or "graphql" in p:
        if p.endswith("/export"):
            return {"status": 200, "content_type": "application/x-ndjson", "stream_kind": "api_ndjson"}
        if "/auth" in p or "/login" in p:
            return json_page({"access_token": g.jwt(), "token_type": "Bearer", "expires_in": 3600, "refresh_token": g.refresh_token(), "api_key": g.api_key()})
        if "/jobs/" in p:
            jid = p.split("/jobs/", 1)[1] or "job_unknown"
            state["jobProgress"] = min(95, state.get("jobProgress", 0) + g.int(4, 12))
            return json_page({"id": jid, "object": "job", "status": "finalizing" if state["jobProgress"] >= 95 else "running",
                              "progress": state["jobProgress"], "eta_seconds": max(3, 90 - state["jobProgress"])})
        if "/keys" in p:
            return json_page({"object": "list", "data": [
                {"id": "key_" + g.str(_LOWER, 10), "object": "api_key", "name": g.pick(DATA["apps"]),
                 "key": g.api_key(), "created_at": g.iso(240), "last_used_at": g.stamp(1)}
                for _ in range(3)
            ], "has_more": False})
        if "/health" in p:
            return json_page({"status": "ok", "version": "4.12.3", "region": g.pick(DATA["regions"]), "uptime_s": g.int(100000, 9000000)})
        if method == "POST":
            return json_page({"ok": True, "id": "job_" + g.str(_LOWER, 12), "status": "queued", "message": "Request accepted for processing"}, 202)
        users = []
        for _ in range(25):
            u = g.user()
            users.append({"id": u["id"], "object": "user", "name": u["name"], "email": u["email"], "plan": u["plan"],
                          "status": u["status"], "role": u["role"], "mrr": float(u["mrr"]), "country": u["country"],
                          "created_at": u["created"], "last_seen_at": u["seen"]})
        return json_page({"object": "list", "url": "/api/v1/users", "data": users, "has_more": True, "next_cursor": next_cursor})

    if "/export" in p or "/download" in p or p.endswith((".csv", ".sql", ".ndjson", ".zip", ".bak")):
        if "invoice" in p:
            return {"status": 200, "content_type": "text/csv; charset=utf-8", "stream_kind": "invoices_csv"}
        if "log" in p:
            return {"status": 200, "content_type": "application/x-ndjson", "stream_kind": "api_ndjson"}
        return {"status": 200, "content_type": "text/csv; charset=utf-8", "stream_kind": "users_csv"}

    if "/login" in p or "/signin" in p:
        csrf = g.csrf()
        if method == "POST":
            if "loginAttempts" not in state:
                state["loginAttempts"] = 5
            state["loginAttempts"] = max(0, state["loginAttempts"] - 1)
            attempts = state["loginAttempts"]
            message = ("Invalid email or password. {} attempt{} remaining before the account is temporarily locked.".format(attempts, "" if attempts == 1 else "s")
                       if attempts > 0 else "Account temporarily locked after too many failed attempts. Try again in 15 minutes.")
            content = (
                '<div style="max-width:380px;margin:60px auto" class="card"><h1>Sign in to {}</h1>'
                '<div class="err">{}</div>'
                '<form method="post" action="/login"><input type="hidden" name="_csrf" value="{}">'
                '<p><input type="email" name="email" value="ops@{}"></p>'
                '<p><input type="password" name="password" value=""></p>'
                "<p><button type=\"submit\">Sign in</button></p></form>"
                '<p class="muted"><a href="/forgot">Forgot password?</a> · <a href="/sso">Continue with SSO</a></p></div>'
            ).format(esc(brand), esc(message), csrf, esc(domain))
            return page("Sign in", content)
        content = (
            '<div style="max-width:380px;margin:60px auto" class="card"><h1>Sign in to {}</h1>'
            '<form method="post" action="/login"><input type="hidden" name="_csrf" value="{}">'
            '<p><input type="email" name="email" value="ops@{}"></p>'
            '<p><input type="password" name="password" value=""></p>'
            "<p><button type=\"submit\">Sign in</button></p></form>"
            '<p class="muted"><a href="/forgot">Forgot password?</a> · <a href="/sso">Continue with SSO</a></p></div>'
        ).format(esc(brand), csrf, esc(domain))
        return page("Sign in", content)

    if "/forgot" in p or "/reset" in p or "/password" in p:
        if method == "POST":
            content = (
                '<div style="max-width:380px;margin:60px auto" class="card"><h1>Check your inbox</h1>'
                '<div class="err" style="background:#e3f9e5;border-color:#a7e3b5">If an account exists for that address, a reset link has been sent.</div>'
                '<p><a href="/email/preview?t={}">Open email preview (staging)</a></p></div>'
            ).format(next_cursor)
            return page("Check your inbox", content)
        content = (
            '<div style="max-width:380px;margin:60px auto" class="card"><h1>Reset your password</h1>'
            '<form method="post" action="/forgot"><input type="hidden" name="_csrf" value="{}">'
            '<p><input type="email" name="email" value="ops@{}"></p>'
            "<p><button type=\"submit\">Send reset link</button></p></form></div>"
        ).format(g.csrf(), esc(domain))
        return page("Reset password", content)

    if "/settings" in p or "/keys" in p:
        rows = "".join(
            "<tr><td><code>{}</code></td><td>{}</td><td>{}</td><td>{}</td></tr>".format(
                g.api_key(), esc(g.pick(DATA["apps"])), g.iso(200), g.stamp(2))
            for _ in range(3)
        )
        content = (
            "<h1>Settings</h1><div class=\"card\"><h2>Workspace</h2>"
            '<form method="post" action="/settings"><input type="hidden" name="_csrf" value="{}">'
            '<p><input name="name" value="Acme Workspace"></p><p><input name="email" value="{}"></p>'
            '<p><button type="submit">Save settings</button></p></form></div>'
            "<div class=\"card\"><h2>API keys</h2><table><thead><tr><th>Key</th><th>App</th><th>Created</th><th>Last used</th></tr></thead><tbody>{}</tbody></table>"
            '<p class="muted"><a href="/api/v1/keys">View via API</a></p></div>'
        ).format(g.csrf(), esc(g.email()), rows)
        return page("Settings", content)

    if "/billing" in p or "/invoice" in p:
        rows = []
        for _ in range(15):
            v = g.invoice()
            rows.append(['<a href="/export/invoices.csv?invoice={}">{}</a>'.format(v["id"], v["id"]),
                         v["date"], "$" + v["amount"], status_tag(v["status"]), "Visa •••• " + v["last4"]])
        content = (
            "<h1>Billing</h1><div class=\"card\"><h2>Invoices</h2>{}"
            '<div class="muted" style="margin-top:10px"><a href="/export/invoices.csv?cursor={}">Download all (CSV)</a>'
            ' · <a href="/billing?cursor={}">Next page →</a></div></div>'
        ).format(_table(["Invoice", "Date", "Amount", "Status", "Card"], rows), next_cursor, next_cursor)
        return page("Billing", content)

    if "/logs" in p or "/audit" in p:
        lines = "\n".join(esc(g.log_line()) for _ in range(40))
        content = "<h1>Live logs</h1><div class=\"card\"><pre>{}</pre></div>".format(lines)
        return page("Live logs", content, refresh=3)

    if "/admin/users/" in p and p.count("/") >= 3:
        u = g.user()
        content = (
            "<h1>{} <span class=\"muted\">({})</span></h1><div class=\"card\"><p>Email: {}<br>"
            "Created: {}<br>Last seen: {} from {}</p><p><code>{}</code></p>"
            '<p><a href="/export/users.csv?user={}">Export data</a> · <a href="/settings">Manage API keys</a></p></div>'
        ).format(esc(u["name"]), esc(p.split("/")[-1]), esc(u["email"]), u["created"], u["seen"], u["ip"], g.api_key(), esc(u["id"]))
        return page(u["name"], content)

    if "/admin" in p or "/users" in p or "/customers" in p or "/dashboard" in p or p == "/":
        if "/users" in p or "/customers" in p or "/admin" in p:
            total_pages = FakeGen("{}|meta|total-pages".format(meta_seed)).int(120, 999)
            current = max(1, min(n, total_pages))
            rows = []
            for _ in range(25):
                u = g.user()
                rows.append(['<a href="/admin/users/{}">{}</a>'.format(u["id"], esc(u["name"])), esc(u["email"]),
                             esc(u["plan"]), status_tag(u["status"]), "$" + u["mrr"], u["created"]])
            content = (
                "<h1>Customers</h1><div class=\"card\"><form method=\"get\" action=\"/admin/users\">"
                '<input name="q" placeholder="Search customers…"><button type="submit">Search</button>'
                ' <a href="/export/users.csv?cursor={}">Export CSV</a></form></div>'
                "<div class=\"card\" style=\"padding:0\">{}</div>"
                '<div class="muted" style="margin-top:10px">Showing {}–{} of {} · <a href="/admin/users?cursor={}">Next page →</a></div>'
            ).format(next_cursor, _table(["Name", "Email", "Plan", "Status", "MRR", "Created"], rows),
                     (current - 1) * 25 + 1, current * 25, "{:,}".format(total_pages * 25), next_cursor)
            return page("Customers", content)
        stats = [("MRR", "$" + g.money(18000, 92000)), ("Active customers", str(g.int(180, 4200))),
                 ("API requests (24h)", str(g.int(120000, 3900000))), ("Open invoices", str(g.int(1, 64)))]
        rows = []
        for _ in range(8):
            u = g.user()
            rows.append(['<a href="/admin/users/{}">{}</a>'.format(u["id"], esc(u["name"])), esc(u["email"]),
                         esc(u["plan"]), status_tag(u["status"]), "$" + u["mrr"]])
        stats_html = "".join('<div class="card" style="display:inline-block;margin-right:10px;min-width:150px"><span class="muted">{}</span><br><b style="font-size:20px">{}</b></div>'.format(esc(k), esc(v)) for k, v in stats)
        activity = "".join("<li>{} <span class=\"muted\">· {} min ago</span></li>".format(esc(g.activity()), g.int(1, 59)) for _ in range(7))
        content = (
            "<h1>Overview</h1><div>{}</div><h2>Latest customers</h2>"
            "<div class=\"card\" style=\"padding:0\">{}</div>"
            '<p><a href="/admin/users?cursor={}">View all customers →</a> · <a href="/export/users.csv?cursor={}">Export customers</a> · '
            '<a href="/files">Browse files</a> · <a href="/logs">Live logs</a> · <a href="/api/v1/users?cursor={}">API: list users</a></p>'
            "<h2>Recent activity</h2><div class=\"card\"><ul class=\"muted\">{}</ul></div>"
        ).format(stats_html, _table(["Name", "Email", "Plan", "Status", "MRR"], rows), next_cursor, next_cursor, next_cursor, activity)
        return page("Overview", content)

    if "/search" in p:
        results = []
        for _ in range(15):
            pg = g.pick(DATA["sitePages"])
            link = "/search?cursor=" + next_cursor
            results.append('<div style="margin-bottom:12px"><a href="{}"><b>{}</b></a><br>'
                           '<span class="muted">https://app.{}{}?ref={}</span><br>{}. '
                           '<a href="{}">Read more</a></div>'.format(
                               link, esc(g.pick(DATA["taglines"])), esc(domain), pg,
                               g.str(_LOWER, 10), esc(g.pick(DATA["taglines"])), link))
        content = "<h1>Search</h1><div class=\"card\">{}</div><p><a href=\"/search?cursor={}\">Next page →</a></p>".format("".join(results), next_cursor)
        return page("Search", content)

    if method in ("POST", "PUT", "PATCH", "DELETE"):
        content = (
            "<h1>Processing request</h1><div class=\"card\"><p>Your request has been queued as "
            "<code>job_{}</code>.</p><p class=\"muted\">Status: <b>running</b> · queue position {} · estimated time {} minutes</p>"
            '<p class="muted"><a href="/logs?cursor={}">View processing log</a></p></div>'
        ).format(g.str(_LOWER, 14), g.int(1, 40), g.int(2, 30), next_cursor)
        return page("Processing", content, refresh=2)

    if "/status" in p:
        services = "".join('<tr><td>{}</td><td><span class="tag ok">operational</span></td></tr>'.format(esc(s))
                          for s in ["API", "Dashboard", "Webhooks", "Exports", "Authentication", "Billing"])
        content = '<h1>System status</h1><div class="card"><table><tbody>{}</tbody></table></div>'.format(services)
        return page("Status", content)

    content = (
        "<h1>404 — Page not found</h1><div class=\"card\"><p>We couldn't find <code>{}</code>.</p>"
        '<form method="get" action="/search"><input name="q" placeholder="Search…"><button type="submit">Search</button></form>'
        '<p class="muted">Popular pages: {}</p></div>'
    ).format(esc(path), " · ".join('<a href="{}">{}</a>'.format(pg, esc(pg)) for pg in DATA["sitePages"][:10]))
    return page("Not found", content, status=404)


def stream_chunks(kind, seed=None, on_secret=None, secret=None):
    """Infinite generator of plausible export chunks (deterministic for a given seed)."""
    g = FakeGen(seed, on_secret, secret)
    if kind == "invoices_csv":
        yield "invoice_id,customer,amount,currency,status,issued_at,card_last4\n"
        while True:
            parts = []
            for _ in range(8):
                v = g.invoice()
                parts.append("{},{},{},EUR,{},{},{}\n".format(v["id"], v["customer"], v["amount"], v["status"], v["date"], v["last4"]))
            yield "".join(parts)
    if kind == "api_ndjson":
        while True:
            parts = []
            for _ in range(6):
                u = g.user()
                parts.append(json.dumps({"id": u["id"], "object": "user", "name": u["name"], "email": u["email"],
                                         "plan": u["plan"], "status": u["status"], "api_key": g.api_key()},
                                        separators=(",", ":")) + "\n")
            yield "".join(parts)
    yield "id,email,name,plan,status,mrr,created_at,card_last4,api_key\n"
    while True:
        parts = []
        for _ in range(8):
            u = g.user()
            parts.append("{},{},{},{},{},{},{},{},{}\n".format(
                u["id"], u["email"], u["name"], u["plan"], u["status"], u["mrr"], u["created"], u["last4"], g.api_key()))
        yield "".join(parts)


def extract_cursor(query):
    try:
        qs = parse_qs(query or "", keep_blank_values=False)
    except Exception:
        qs = {}
    for key in ("cursor", "page", "c"):
        values = qs.get(key)
        if values:
            return values[0]
    return ""
