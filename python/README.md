# cyberlabirinto (Python)

Python adapter for **Cyber Labirinto** — the infinite fake-SaaS labyrinth and
low-CPU tarpit for malicious bots. Pure standard library, no dependencies.

It wraps ASGI (FastAPI, Starlette, Django, Litestar) and WSGI (Flask, Django)
applications with the same detection rules and fake-data lists as the
JavaScript core (`rules/detection.json`, `rules/fake_data.json`).

## Install

```bash
pip install cyberlabirinto
# or from this repository:
pip install ./python
```

## FastAPI / Starlette (ASGI)

```python
from fastapi import FastAPI
from cyberlabirinto import LabirintoASGIMiddleware

app = FastAPI()
app.add_middleware(
    LabirintoASGIMiddleware,
    preset="balanced",                 # gentle | balanced | strict | paranoid
    mode="enforce",                    # enforce | monitor (shadow) | off
    secret="change-me-in-production",  # same value across instances
    block_mode="deny",                 # deny (429) | blackhole | tarpit
    on_event=lambda e: print(e),
)

@app.get("/pricing")
def pricing():
    return "<h1>Real pricing</h1>"
```

ASGI features: honeypot injection into small HTML responses, paced endless
streams (`/export/users.csv`, `/api/v1/export`) with disconnect detection,
fake JSON APIs with endless pagination, fake `.env`/`.git`/WordPress decoys,
realistic honeytoken credentials sealed with a keyed tag (verifiable across instances sharing the secret) plus a bounded registry fast path, shadow mode, events, bounded LRU+TTL store, secret-derived trap namespace, per-deployment CSS/version/workspace, static-asset-safe scoring.

## Flask / Django (WSGI)

```python
from flask import Flask
from cyberlabirinto import LabirintoWSGIMiddleware

app = Flask(__name__)
app.wsgi_app = LabirintoWSGIMiddleware(app.wsgi_app, preset="balanced", secret="change-me")
```

WSGI streaming blocks a worker thread while pacing chunks: keep
`tarpit={"max_bytes_per_stream": 1500, "chunk_interval_ms": 250}`, or prefer
ASGI / the Node reverse proxy for high-traffic traps.

Django ASGI (`asgi.py`):

```python
from cyberlabirinto import LabirintoASGIMiddleware
application = LabirintoASGIMiddleware(application, preset="balanced", secret="change-me")
```

## Options

| Option | Default | Meaning |
|---|---|---|
| `preset` | `"balanced"` | Threshold preset: `gentle`, `balanced`, `strict`, `paranoid` |
| `mode` | `"enforce"` | `enforce`, `monitor` (never interferes, reports `shadowWouldBe`), `off` |
| `block_mode` | `"deny"` | `deny` (429 + Retry-After), `blackhole` (endless fake check page), `tarpit` |
| `secret` | random | Stable key for `botId` and fake brand across instances |
| `thresholds` | preset | Override `suspect`, `tarpit`, `block`, `halfLifeMs`, `blockBaseMs`, `blockMaxMs` |
| `tarpit` | see below | `max_bytes_per_stream` (2000), `chunk_interval_ms` (200), `pacing_jitter` (0.3), `max_duration_s` (600), `page_delay_ms` (120, 650) |
| `allow_verified_bots` | `True` | Declared search/uptime bots pass unless they probe sensitive paths |
| `verify_bot` | `None` | `(info) -> True | False | None` hook |
| `allow` | `None` | `(info) -> bool` allowlist (API partners, health checks) |
| `max_entries` / `ttl_ms` | 50000 / 3600000 | Bounded in-memory store |
| `trap_prefix` | derived | `None` → `'/_' + token(secret, 'trapPrefix')[:5] + '/'` |
| `on_event` | `None` | Callback receiving event dicts |
| `inject_honeypots` | `True` | Inject invisible trap link into real HTML (ASGI) |
| `now` | `time.time()*1000` | Injectable clock for tests |

## Detection (shared with the JS core)

Honeytoken registry hits: any credential issued by the maze (150; legacy `clh_…`
also matched) · trap namespace derived from the secret (80) · vulnerability path
probes (30–50) · AI crawlers such as GPTBot/ClaudeBot/CCBot/Bytespider (25) ·
automation UAs (18–45) · browser/header contradictions (6–10) · missing UA (12)
· missing cookies (5) · velocity, robotic timing, 404 ratio, path diversity.
Scores decay with the preset half-life; thresholds escalate
`pass → monitor → tarpit → block` with exponential block durations. Static
subresources and `OPTIONS` preflights do not feed velocity/cookie/404 signals.

Pages and streams are derived from a PRNG keyed by (secret, bot id, URL, cursor):
unpredictable from outside, stable on refetch, coherent pagination, dates
relative to today, combinatorial brands, realistic credentials without markers.

Not in the Python subset (available in the Node/Fetch adapters): `identityCookie`,
per-deployment `serverHeader`, WebSocket proxying. The Lua/OpenResty integration
keeps `/__cl/` as its default prefix (override with `init({ trap_prefix = ... })`).

## Tests

```bash
pip install pytest fastapi starlette flask django lupa
PYTHONPATH=python pytest python/tests -q   # 30 tests: core, ASGI/WSGI, real frameworks, Lua script
```

## More

Full feature set, adapters for Node/Express/Fastify/Workers/Deno/Bun/Next.js,
the standalone reverse proxy, benchmarks and deployment guides are in the main
[README](../README.md) of the repository.
