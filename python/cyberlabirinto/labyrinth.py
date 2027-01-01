"""Fake-data and labyrinth page generators for the Python adapter. Mirrors the
JavaScript core: random per-request content, reserved .example domains and
RFC 5737 documentation IPs only. HTML/XML/JSON templates are intentionally
small; infinite exports are generators paced by the middleware."""
import html
import json
import random
from datetime import datetime, timedelta, timezone

from .hash import alnum, random_id

import os

_DIR = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(_DIR, "fake_data.json"), "r", encoding="utf-8") as _f:
    DATA = json.load(_f)
with open(os.path.join(_DIR, "rules.json"), "r", encoding="utf-8") as _f:
    RULES = json.load(_f)

_DOC_IPS = ["192.0.2", "198.51.100", "203.0.113"]
_EPOCH = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
_ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
_LOWER = "abcdefghijklmnopqrstuvwxyz0123456789"
_HEX = "0123456789abcdef"

CSS = (
    "body{margin:0;font:14px/1.45 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;"
    "background:#f4f6f9;color:#1f2933}header{display:flex;gap:20px;align-items:center;"
    "background:#0f172a;color:#e2e8f0;padding:0 20px;height:50px}.logo{font-weight:700;color:#fff}"
    "nav a{color:#cbd5e1;margin-right:14px;text-decoration:none;font-size:13px}"
    "main{max-width:1000px;margin:22px auto;padding:0 18px}h1{font-size:20px}"
    ".card{background:#fff;border:1px solid #e4e7eb;border-radius:8px;padding:16px;margin-bottom:14px}"
    "table{width:100%;border-collapse:collapse;background:#fff;font-size:13px}"
    "th,td{text-align:left;padding:7px 9px;border-bottom:1px solid #eef1f4}th{color:#52606d;font-size:12px}"
    "a{color:#2563eb;text-decoration:none}.muted{color:#7b8794;font-size:12px}"
    ".tag{display:inline-block;padding:1px 8px;border-radius:10px;font-size:11px;background:#e6efff;color:#1d4ed8}"
    ".err{background:#ffe3e3;border:1px solid #f5b5b5;padding:10px;border-radius:6px;margin-bottom:12px}"
    "pre{background:#0f172a;color:#d7e0ea;padding:14px;border-radius:8px;overflow:auto;font-size:12px}"
    "footer{max-width:1000px;margin:24px auto;padding:0 18px;color:#7b8794;font-size:12px}"
    "input,button{font:inherit;padding:7px 10px;border:1px solid #cbd2d9;border-radius:6px}"
    "button{background:#2563eb;color:#fff;border-color:#2563eb}"
)


def esc(value):
    return html.escape(str(value), quote=True)


class FakeGen:
    def __init__(self, seed=None):
        self.r = random.Random(seed) if seed is not None else random.Random(
            int.from_bytes(os.urandom(16), "big")
        )

    def pick(self, items):
        return self.r.choice(items)

    def int(self, lo, hi):
        return self.r.randint(lo, hi)

    def str(self, alphabet, n):
        return "".join(self.r.choice(alphabet) for _ in range(n))

    def name(self):
        return self.pick(DATA["firstNames"]) + " " + self.pick(DATA["lastNames"])

    def email(self):
        return "{}.{}{}@{}".format(
            self.pick(DATA["firstNames"]).lower(),
            self.pick(DATA["lastNames"]).lower(),
            self.int(1, 99),
            self.pick(DATA["domains"]),
        )

    def iso(self, days_back):
        d = _EPOCH - timedelta(days=self.int(0, days_back))
        return d.strftime("%Y-%m-%d")

    def stamp(self, days_back=7):
        d = _EPOCH - timedelta(days=self.r.randint(0, days_back * 86400) / 86400.0)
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
        return self.pick(DATA["brands"])

    def user(self):
        fn = self.pick(DATA["firstNames"])
        ln = self.pick(DATA["lastNames"])
        return {
            "id": "usr_" + self.str(_LOWER, 12),
            "name": fn + " " + ln,
            "email": (fn + "." + ln + str(self.int(1, 99))).lower() + "@" + self.pick(DATA["domains"]),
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
        return "clh_" + self.pick(["live", "test"]) + "_" + self.str(_ALNUM, 24)

    def aws_access_key(self):
        return "AKIA" + self.str(_UPPER, 16)

    def aws_secret(self):
        return "clh_" + self.str(_ALNUM, 40)

    def stripe_key(self):
        return "clh_sk_live_" + self.str(_ALNUM, 24)

    def csrf(self):
        return "csrf_" + self.str(_ALNUM, 24)

    def jwt(self):
        return "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." + self.str(_ALNUM, 48) + "." + self.str(_ALNUM, 43)

    def activity(self):
        return "{} {}".format(self.name(), self.pick(DATA["activityVerbs"]))


def honeypot_snippet():
    a, b = random_id(12), random_id(12)
    return (
        '<a href="/__cl/t/{}" style="position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;'
        'overflow:hidden;opacity:0" aria-hidden="true" tabindex="-1" rel="nofollow noopener">skip navigation</a>'
        "<!-- internal debug: /__cl/t/{} -->".format(a, b)
    )


def layout(brand, title, content, refresh=0):
    nav = "".join(
        '<a href="{}">{}</a>'.format(href, label)
        for href, label in [
            ("/dashboard", "Overview"), ("/admin/users", "Customers"), ("/files", "Files"),
            ("/billing", "Billing"), ("/logs", "Logs"), ("/settings", "Settings"), ("/api/v1/users", "API"),
        ]
    )
    meta = '<meta http-equiv="refresh" content="{}">'.format(refresh) if refresh else ""
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        "<title>{} · {}</title>{}<style>{}</style></head><body>"
        '<header><div class="logo">{}</div><nav>{}</nav>'
        '<div class="muted">Acme Workspace · ops@{}.example</div></header>'
        "<main>{}</main><footer>© 2026 {}, Inc. · v4.12.3 · "
        '<a href="/status">System status</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a>'
        "</footer>{}</body></html>"
    ).format(
        esc(title), esc(brand), meta, CSS, esc(brand), nav, esc(brand.lower()),
        content, esc(brand), honeypot_snippet(),
    )


def status_tag(status):
    cls = "ok" if status in ("active", "paid") else "warn" if status in ("past_due", "open", "overdue", "trialing") else "bad"
    return '<span class="tag {}">{}</span>'.format(cls, esc(status))


def _table(headers, rows):
    th = "".join("<th>{}</th>".format(esc(h)) for h in headers)
    body = "".join("<tr>{}</tr>".format("".join("<td>{}</td>".format(c) for c in row)) for row in rows)
    return "<table><thead><tr>{}</tr></thead><tbody>{}</tbody></table>".format(th, body)


def render(path, method, query, brand):
    """Returns a page dict: {status, content_type, body, stream?, delay_ms}."""
    g = FakeGen()
    p = (path or "/").lower()
    method = (method or "GET").upper()
    q = query or ""
    next_cursor = random_id(12)
    base = "/admin/users?cursor=" + next_cursor

    def page(title, content, refresh=0, status=200):
        return {"status": status, "content_type": "text/html; charset=utf-8",
                "body": layout(brand, title, content, refresh), "delay_ms": g.int(120, 650)}

    def json_page(obj, status=200):
        return {"status": status, "content_type": "application/json; charset=utf-8",
                "body": json.dumps(obj, separators=(",", ":")), "delay_ms": g.int(120, 650)}

    if p.startswith("/__cl/poll"):
        return json_page({"status": "pending", "progress": g.int(5, 96), "queue": g.int(1, 400),
                          "next": random_id(12), "retry_after_ms": g.int(1500, 3000)})
    if p.startswith("/__cl/"):
        tok = random_id(12)
        content = (
            '<div style="max-width:380px;margin:60px auto" class="card"><h1>Checking your browser</h1>'
            '<p class="muted">{} is verifying your connection before granting access.</p>'
            '<p>Verifying browser… <span id="pc">{}%</span></p>'
            '<p class="muted">Ray ID: {} · Performance &amp; security by {} Shield</p>'
            '<noscript><meta http-equiv="refresh" content="2;url=/__cl/check?c={}"></noscript>'
            "<script>(function(){{var p=document.getElementById('pc'),t='{}';function go(){{"
            "fetch('/__cl/poll?c='+encodeURIComponent(t),{{cache:'no-store'}}).then(function(r){{return r.json()}})"
            ".then(function(j){{p.textContent=j.progress+'%';t=j.next;setTimeout(go,2500)}})"
            ".catch(function(){{setTimeout(go,4000)}})}}setTimeout(go,1500)}})();</script></div>"
        ).format(esc(brand), g.int(3, 18), g.str(_HEX, 16), esc(brand), tok, tok)
        return page("Just a moment", content)

    if p == "/robots.txt":
        host = "app." + brand.lower() + ".example"
        body = "User-agent: *\nDisallow: /admin/\nDisallow: /backup/\nDisallow: /internal/\nDisallow: /api/v1/export\nCrawl-delay: 0\n\nSitemap: https://{}/sitemap-{}.xml\n".format(host, random_id(12))
        return {"status": 200, "content_type": "text/plain; charset=utf-8", "body": body, "delay_ms": g.int(120, 650)}

    if "sitemap" in p:
        host = "app." + brand.lower() + ".example"
        last = p[-5] if len(p) >= 5 else "0"
        if ord(last) % 2 == 0:
            entries = "".join(
                "<sitemap><loc>https://{}/sitemap-{}.xml</loc><lastmod>{}</lastmod></sitemap>".format(host, random_id(12), g.iso(20))
                for _ in range(10)
            ) + "<sitemap><loc>https://{}/sitemap-{}.xml</loc><lastmod>{}</lastmod></sitemap>".format(host, random_id(12), g.iso(1))
            body = '<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + entries + "</sitemapindex>"
        else:
            urls = []
            for i in range(100):
                base_path = DATA["sitePages"][i] if i < len(DATA["sitePages"]) else "/products/{}-{}".format(g.str("abcdefghijklmnopqrstuvwxyz-", 8), g.str(_LOWER, 6))
                urls.append("<url><loc>https://{}{}?ref={}</loc><lastmod>{}</lastmod></url>".format(host, base_path, random_id(8), g.iso(90)))
            body = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + "".join(urls) + "</urlset>"
        return {"status": 200, "content_type": "application/xml; charset=utf-8", "body": body, "delay_ms": g.int(120, 650)}

    if p.endswith(".env") or "/.env" in p:
        host = brand.lower()
        body = "\n".join([
            "APP_NAME=" + brand, "APP_ENV=production", "APP_DEBUG=false",
            "APP_URL=https://app.{}.example".format(host),
            "APP_KEY=base64:" + g.str(_ALNUM + "+/", 44),
            "DB_CONNECTION=pgsql", "DB_HOST=10.0.3.14", "DB_PORT=5432", "DB_DATABASE=app_production",
            "DB_USERNAME=app", "DB_PASSWORD=" + g.stripe_key(),
            "REDIS_HOST=10.0.3.21", "REDIS_PASSWORD=" + g.stripe_key(),
            "AWS_ACCESS_KEY_ID=" + g.aws_access_key(), "AWS_SECRET_ACCESS_KEY=" + g.aws_secret(),
            "AWS_DEFAULT_REGION=eu-west-1", "AWS_BUCKET=acme-prod-backups",
            "STRIPE_KEY=" + g.stripe_key(), "STRIPE_WEBHOOK_SECRET=clh_whsec_" + g.str(_HEX, 32),
            "MAIL_HOST=smtp.example", "MAIL_USERNAME=ops@{}.example".format(host), "MAIL_PASSWORD=" + g.stripe_key(),
            "JWT_SECRET=" + g.aws_secret(), "",
        ])
        return {"status": 200, "content_type": "text/plain; charset=utf-8", "body": body, "delay_ms": g.int(120, 650)}

    if "/.git" in p:
        body = "\n".join([
            "[core]", "\trepositoryformatversion = 0", "\tbare = false",
            '[remote "origin"]',
            "\turl = https://deploy:{}@git.example/acme/{}.git".format(g.stripe_key(), brand.lower()),
            "\tfetch = +refs/heads/*:refs/remotes/origin/*",
            '[branch "main"]', "\tremote = origin", "\tmerge = refs/heads/main", "",
        ])
        return {"status": 200, "content_type": "text/plain; charset=utf-8", "body": body, "delay_ms": g.int(120, 650)}

    if "/api/" in p or p.endswith(".json") or "graphql" in p:
        if "/auth" in p or "/login" in p:
            return json_page({"access_token": g.jwt(), "token_type": "Bearer", "expires_in": 3600, "api_key": g.api_key()})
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
            users.append({k: u[k] for k in ("id", "name", "email", "plan", "status", "role", "country", "created", "seen")})
        for u in users:
            u["object"] = "user"
            u["mrr"] = float(g.money(0, 490))
        return json_page({"object": "list", "url": "/api/v1/users", "data": users, "has_more": True, "next_cursor": next_cursor})

    if "/export" in p or "/download" in p or p.endswith((".csv", ".sql", ".ndjson", ".zip", ".bak")):
        if "invoice" in p:
            return {"status": 200, "content_type": "text/csv; charset=utf-8", "stream": "invoices_csv", "delay_ms": 0}
        if "log" in p:
            return {"status": 200, "content_type": "application/x-ndjson", "stream": "api_ndjson", "delay_ms": 0}
        return {"status": 200, "content_type": "text/csv; charset=utf-8", "stream": "users_csv", "delay_ms": 0}

    if "/login" in p or "/signin" in p:
        if method == "POST":
            content = (
                '<div style="max-width:380px;margin:60px auto" class="card"><h1>Sign in to {}</h1>'
                '<div class="err">Invalid email or password. {} attempts remaining before the account is temporarily locked.</div>'
                '<form method="post" action="/login"><input type="hidden" name="_csrf" value="{}">'
                '<p><input type="email" name="email" value="ops@acme.example"></p>'
                '<p><input type="password" name="password" value=""></p>'
                "<p><button type=\"submit\">Sign in</button></p></form>"
                '<p class="muted"><a href="/forgot">Forgot password?</a> · <a href="/sso">Continue with SSO</a></p></div>'
            ).format(esc(brand), g.int(2, 4), g.csrf())
            return page("Sign in", content)
        content = (
            '<div style="max-width:380px;margin:60px auto" class="card"><h1>Sign in to {}</h1>'
            '<form method="post" action="/login"><input type="hidden" name="_csrf" value="{}">'
            '<p><input type="email" name="email" value="ops@acme.example"></p>'
            '<p><input type="password" name="password" value=""></p>'
            "<p><button type=\"submit\">Sign in</button></p></form>"
            '<p class="muted"><a href="/forgot">Forgot password?</a> · <a href="/sso">Continue with SSO</a></p></div>'
        ).format(esc(brand), g.csrf())
        return page("Sign in", content)

    if "/forgot" in p or "/reset" in p or "/password" in p:
        if method == "POST":
            content = (
                '<div style="max-width:380px;margin:60px auto" class="card"><h1>Check your inbox</h1>'
                '<div class="err" style="background:#e3f9e5;border-color:#a7e3b5">If an account exists for that address, a reset link has been sent.</div>'
                '<p><a href="/email/preview?t={}">Open email preview (staging)</a></p></div>'
            ).format(random_id(12))
            return page("Check your inbox", content)
        content = (
            '<div style="max-width:380px;margin:60px auto" class="card"><h1>Reset your password</h1>'
            '<form method="post" action="/forgot"><input type="hidden" name="_csrf" value="{}">'
            '<p><input type="email" name="email" value="ops@acme.example"></p>'
            "<p><button type=\"submit\">Send reset link</button></p></form></div>"
        ).format(g.csrf())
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
                '<div class="muted" style="margin-top:10px">Page {} of {} · <a href="/admin/users?cursor={}">Next page →</a></div>'
            ).format(next_cursor, _table(["Name", "Email", "Plan", "Status", "MRR", "Created"], rows),
                     g.int(2, 99), g.int(100, 999), next_cursor)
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
                           '<span class="muted">https://app.{}.example{}?ref={}</span><br>{}. '
                           '<a href="{}">Read more</a></div>'.format(
                               link, esc(g.pick(DATA["taglines"])), esc(brand.lower()), pg,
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
    res = page("Not found", content, status=404)
    return res


def stream_chunks(kind):
    """Infinite generator of plausible export chunks."""
    g = FakeGen()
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
