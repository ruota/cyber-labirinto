<p align="center">
  <img src="assets/banner.svg" alt="Cyber Labirinto" width="100%">
</p>

<p align="center">
  <a href="https://github.com/cyber-labirinto/cyber-labirinto/actions/workflows/ci.yml"><img src="https://github.com/cyber-labirinto/cyber-labirinto/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg" alt="Node >= 18"></a>
  <a href="python/pyproject.toml"><img src="https://img.shields.io/badge/python-%3E%3D3.9-blue.svg" alt="Python >= 3.9"></a>
  <img src="https://img.shields.io/badge/runtime%20dependencies-0-success.svg" alt="zero dependencies">
  <img src="https://img.shields.io/badge/tests-122%20passing-brightgreen.svg" alt="tests">
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-purple.svg" alt="PRs welcome"></a>
</p>

**English** · [Italiano](README.it.md)

> **Don't block the bots. Waste their time.**
>
> Cyber Labirinto is an anti-bot deception layer for SaaS: suspicious agents are
> not told "403". They are dropped into an **infinite, random, fake SaaS** —
> fake customers, fake invoices, fake API keys, endless exports and sitemaps —
> while your real application keeps running at full speed. Zero runtime
> dependencies, a handful of microseconds per request, bounded memory and
> bandwidth.

---

## Why another anti-bot tool?

Blocking a bot teaches it to rotate IP or change User-Agent. Rate limiting costs
you a WAF and still lets the scraper try again. A CAPTCHA asks the bot to solve
a puzzle. **A labyrinth asks the bot to keep working for nothing.**

| | Block / 403 | Rate limit | CAPTCHA / PoW | **Cyber Labirinto** |
|---|---|---|---|---|
| Stops the request | yes | delays | challenges | **no — feeds it fake data** |
| Teaches the bot to retry | yes | yes | yes | **no: 200 OK, plausible content** |
| Pollutes stolen datasets | no | no | no | **yes: 100% generated fakes** |
| Detects credential reuse | no | no | no | **yes: honeytokens, realistic + registry** |
| Works on JSON APIs | yes | yes | no | **yes: fake JSON APIs + endless pagination** |
| CPU cost | low | low | medium (hashing) | **~µs per request, one timer total** |
| Works with any stack | vendor | vendor | vendor | **Node, Express, Fastify, Workers, Deno, Bun, Next.js, Nginx/OpenResty, Python ASGI/WSGI, reverse proxy** |

Inspired by the best of [Anubis](https://github.com/TecharoHQ/anubis),
[Krawl](https://github.com/BlessedRebuS/Krawl), Nepenthes, LaBrea, endlessh,
PHP-HTTP-Tarpit, antlion and others — see [docs/comparison.md](docs/comparison.md).
Cyber Labirinto's bet is different: **the trap is a believable product, not a wall.**

## Features

- **Infinite procedural labyrinth, coherent like a real app** — every response
  is derived from a PRNG keyed by the deployment secret, the opaque bot id, the
  URL and the cursor: random customers, invoices, logs, API keys, sessions,
  files, sitemaps, RSS. Unpredictable from the outside (no seed to infer,
  nothing stored), yet **the same URL refetches to the same page**, page numbers
  and totals stay consistent, login attempts decrement to lockout, job
  progress advances and polls move forward monotonically.
- **Fake procedures that look real** — login failures with decreasing
  attempts and a lockout, password-reset email previews, CSV/NDJSON exports
  that stream forever, sitemap chains, WordPress/PHP/`.env`/`.git` decoys that
  return `200 OK` with plausible secrets; dates relative to today, combinatorial
  brand names, realistic fictional domains.
- **Honeytokens without tell-tale markers** — credentials look real
  (`sk_live_…`, `AKIA…`, 40-char AWS secrets, DB/JWT/SMTP passwords, `ak_live_…`
  API keys) and are **sealed with a keyed tag**: any instance sharing the
  deployment secret recognises a reused credential without shared state (a
  bounded registry is kept only as a fast path; streams never register, so a
  2 MB export cannot flood it). Reuse anywhere in a request → immediate block. Invisible trap
  links live under a per-deployment **secret-derived namespace**
  (`/_xxxxx/t/<id>`), with markup that varies per bot/page and no signature
  comment. Legacy `clh_` tokens are still flagged if you use them yourself.
- **Low CPU by design** — regex detection with no catastrophic backtracking,
  one `setInterval` drives *all* tarpitted connections, generators are pulled
  lazily, response pages are capped at a few KB, `Set`/array windows are bounded.
- **Bounded resources** — global bytes/second budget shared fairly (rotating
  round-robin cursor, no starvation), per-connection byte and time caps, max
  concurrent tarpits, LRU+TTL hard-capped store (50k records by default), bounded
  webhook queue. Backpressure-aware (`drain`).
- **Safe for real humans** — static subresources (`.js`, `.css`, images, fonts,
  …) and CORS `OPTIONS` preflights never feed velocity, timing, path-diversity
  or no-cookie signals, and 404 ratios ignore assets: a page with 50 assets —
  even behind NAT — stays at score 0. Probes and honeytokens on any path are
  still detected.
- **Escalation, not instant ban** — `pass → monitor → tarpit → block` with
  decayed suspicion score and exponential block durations. Auto-whitelisting of
  declared good bots (Googlebot, Bingbot, uptime monitors), with optional
  `verifyBot` hook.
- **Shadow mode** — `mode: 'monitor'` never interferes; it only reports what it
  *would* have done. Perfect for tuning thresholds on real traffic first.
- **Reporting** — structured events via `onEvent`, JSONL file, batched webhook
  with HMAC-SHA256 signature, Prometheus-format metrics.
- **Multi-platform** — one shared rules file, native adapters for Node
  (`http`, Express, Fastify), Fetch API (Cloudflare Workers, Deno, Bun,
  Next.js), Python ASGI (FastAPI, Starlette, Django) and WSGI (Flask, Django),
  plus a standalone reverse proxy and an OpenResty Lua script.
- **Zero runtime dependencies**, ESM, no build step, runs on Node 18+.

## How it works

```mermaid
flowchart LR
    B[Bot] --> I[Identify<br/>botId = keyed hash of IP+UA]
    I --> D[Detect<br/>UA · probes · headers · rate · timing · 404s · honeytokens]
    D --> S[Score<br/>decayed suspicion, half-life 10 min]
    S -->|&lt; suspect| P[Pass through<br/>+ honeypot injection]
    S -->|&gt;= suspect| M[Monitor<br/>pass + events]
    S -->|&gt;= tarpit| T[Tarpit<br/>fake SaaS / endless stream]
    S -->|&gt;= block| X[Block for N minutes<br/>429 or fake blackhole page]
    T --> R[Labyrinth<br/>keyed random pages · coherent state · registered creds]
    X --> E[Events · JSONL · webhook · metrics]
```

1. **Identity** — `botId` is a keyed hash of the client IP and User-Agent
   (configurable proxy trust). No raw IP is stored by default.
2. **Detection** — cheap, ordered heuristics: honeytoken credentials and trap
   namespace first (instant), then known vulnerability/secret-file paths,
   automation User-Agents, browser-vs-headers contradictions, missing cookies,
   velocity, robotic timing regularity, 404 ratio and path diversity.
3. **Scoring** — weights add up and decay exponentially (half-life per preset).
   Three thresholds: `suspect`, `tarpit`, `block`.
4. **Policy** — `pass`, `monitor`, `tarpit`, `block` (exponential backoff,
   capped). Monitor mode runs the same logic without interfering.
5. **Response** — pages and streams come from a PRNG keyed by the deployment
   secret, the opaque `botId`, the URL and the cursor. A bot cannot infer the
   seed (128-bit random secret, keyed inputs), yet refetching the same URL
   returns the same page, cursors embed the page number plus a keyed tag and
   pagination is coherent. Trap links are deterministic per bot/page under the
   secret-derived namespace; timing is jittered; `Server` headers are left to
   your own stack unless you opt in. An optional first-party `identityCookie`
   keeps the score when a bot rotates IP but keeps cookies.
6. **Reporting** — every escalation becomes an event (throttled per bot) that
   can go to stdout, a JSONL file, a signed webhook and Prometheus counters.

## Quick start

### Node / Express

```js
import express from 'express';
import { createLabirinto } from 'cyber-labirinto';

const lab = createLabirinto({ preset: 'balanced', secret: process.env.LABIRINTO_SECRET });
const app = express();
app.use(lab.middleware()); // humans pass through, bots get the maze
app.get('/', (req, res) => res.send('<h1>Real SaaS</h1>'));
app.listen(3000);
```

### Fastify

```js
import Fastify from 'fastify';
import { createFastifyLabirinto } from 'cyber-labirinto/adapters/fastify';

const { plugin } = createFastifyLabirinto({ preset: 'balanced', secret: process.env.LABIRINTO_SECRET });
const app = Fastify();
await app.register(plugin);
```

### Cloudflare Workers / Deno / Bun / Next.js (Fetch API, edge-safe)

```js
import { createFetchLabirinto } from 'cyber-labirinto/adapters/fetch';

const lab = createFetchLabirinto({ preset: 'balanced', secret: env.LABIRINTO_SECRET });

export default {
  async fetch(request, env) {
    const decision = lab.inspect(request);
    if (decision.action === 'pass' || decision.action === 'monitor') {
      return lab.wrap(await fetch(request), decision); // + honeypot injection
    }
    return lab.respond(decision, request); // fake pages / paced stream / 429
  },
};
```

### Any stack, zero code changes: reverse proxy

```bash
npx cyber-labirinto proxy --upstream http://127.0.0.1:3000 --port 8080
# or
docker build -t cyber-labirinto . && docker run -p 8080:8080 -e UPSTREAM=http://host.docker.internal:3000 cyber-labirinto
```

Point Nginx/Caddy/Traefik at `:8080`. Works for PHP, Python, Java, Rails,
WordPress, Go — anything. See [integrations/nginx/nginx.conf.example](integrations/nginx/nginx.conf.example).

### Python (ASGI / WSGI)

```python
from fastapi import FastAPI
from cyberlabirinto import LabirintoASGIMiddleware

app = FastAPI()
app.add_middleware(LabirintoASGIMiddleware, preset="balanced", secret="change-me")
```

Flask/Django WSGI: `app.wsgi_app = LabirintoWSGIMiddleware(app.wsgi_app, preset="balanced")`.
The Python package shares `rules/detection.json` and `rules/fake_data.json` with
the JS core and covers detection, escalation, fake pages, endless exports and
honeypot injection on ASGI.

### Try the demo

```bash
npm run demo          # http://127.0.0.1:8099 — fake SaaS "Acme Analytics"
```

Open it in a browser: everything works. Hammer it with curl:

```bash
for i in $(seq 1 8); do curl -s -o /dev/null -w "%{http_code} " http://127.0.0.1:8099/api/data; done; echo
# 200 200 200 429 429 429 429 429
```

```
[monitor] score=23 GET /api/data ua.curl,session.noCookies
[tarpit]  score=46 GET /api/data ua.curl,session.noCookies
[block]   score=92 GET /api/data ua.curl,session.noCookies
```

<p align="center"><img src="assets/demo.svg" alt="Demo terminal: curl escalates from monitor to tarpit to 429" width="820"></p>

Request #2 returned `200 OK` with a JSON list of 25 fake customers and a
`next_cursor`. Request #3 returned another fake page. Request #4 got `429` with
`Retry-After`. A real browser never sees any of it.

## Configuration

```js
createLabirinto({
  preset: 'balanced',        // gentle | balanced | strict | paranoid
  mode: 'enforce',           // enforce | monitor (shadow) | off
  secret: process.env.LABIRINTO_SECRET, // keep stable across instances
  trustProxy: 1,             // false | true | number of proxies (XFF from the right)
  blockMode: 'deny',         // deny (429) | blackhole (endless fake check) | tarpit
  injectHoneypots: true,     // inject invisible trap links into real HTML
  allowVerifiedBots: true,   // declared search/uptime bots pass (unless they probe)
  verifyBot: (info) => null, // optional sync hook: true | false | null
  allow: (info) => false,    // optional allowlist hook (API partners, ...)
  protectPaths: null,        // null = everything, or ['/admin', '/api']
  ignorePaths: ['/static/'],
  thresholds: { suspect: 20, tarpit: 45, block: 90, halfLifeMs: 600000, blockBaseMs: 900000, blockMaxMs: 86400000 },
  trapPrefix: null,          // null = derived from secret (e.g. '/_k3J9x/')
  serverHeader: null,        // null = keep your framework's Server header
  identityCookie: false,     // opt-in: first-party cookie survives IP rotation
  tarpit: {
    maxConcurrent: 1000,     // simultaneous slow connections
    bytesPerSecond: 64000,   // GLOBAL outbound budget for all tarpits
    chunkSize: 512,
    tickMs: 200,
    pacingJitter: 0.3,       // +/- randomness on chunk pacing
    maxDurationMs: 600000,   // per connection
    maxBytesPerStream: 2000000,
    pageDelay: { min: 120, max: 650 }, // ms delay before fake pages (jittered)
  },
  webhook: { url: 'https://…', secret: '…', batchSize: 50, flushMs: 2000 },
  logFile: '/var/log/labirinto.jsonl',
  onEvent: (event) => console.log(event),
  maxEntries: 50000,         // bounded in-memory store
  ttlMs: 3600000,
  includeIp: false,          // include raw IP in events (default: only botId)
});
```

Presets:

| Preset | suspect | tarpit | block | half-life | block base |
|---|---|---|---|---|---|
| `gentle` | 35 | 75 | 150 | 15 min | 10 min |
| `balanced` (default) | 20 | 45 | 90 | 10 min | 15 min |
| `strict` | 12 | 30 | 65 | 20 min | 30 min |
| `paranoid` | 8 | 20 | 45 | 30 min | 60 min |

Block duration doubles per offense up to `blockMaxMs` (24 h default).

### Detection signals

| Signal | Weight |
|---|---|
| Honeytoken: any credential issued by the maze, in URL/headers/cookie (registry lookup; legacy `clh_…` also matched) | 150 |
| Trap namespace (secret-derived `/<id>/…`, e.g. `/_k3J9x/…`) or invisible honeypot link | 80 |
| `path.*` probes: `.env`, `.git`, `wp-login`, `phpmyadmin`, backups, traversal, SQLi/XSS/JNDI, shell, actuator | 30–50 |
| Automation UA: curl, wget, python-requests, Go-http-client, Java, node-fetch, Scrapy, HeadlessChrome, Playwright, scanners | 18–45 |
| AI crawlers: GPTBot, ClaudeBot, CCBot, Bytespider, PerplexityBot, Amazonbot, Applebot-Extended, Meta-ExternalAgent, … | 25 |
| Browser UA missing `Accept-Language` / `Sec-Fetch-*` / `Accept-Encoding` / sending `Accept: */*` | 6–10 each |
| Missing UA | 12 |
| No cookies on navigation | 5 |
| Velocity above 10 req/10 s (non-static requests only) | +4 per extra, max 40 |
| Robotic timing regularity (CV < 0.18 over ≥ 6 requests) | 12 |
| 404 ratio > 50% after 5 requests (assets ignored) | 15 |
| Path diversity > 15 distinct paths in last 20 | 10 |
| Fake "good bot" (claims Googlebot but probes sensitive paths, or `verifyBot` says no) | 40 |

Weights live in [`rules/detection.json`](rules/detection.json) and are shared by
the JS and Python cores.

### Events, webhook, metrics

```json
{"ts":"2026-01-01T12:00:00.000Z","event":"tarpit","botId":"kQ2…","score":46,
 "reasons":[{"id":"ua.curl","weight":18},{"id":"session.noCookies","weight":5}],
 "method":"GET","path":"/api/data","ua":"curl/8.5.0"}
```

Webhook batches are `POST`ed as `{"events":[…],"sent_at":"…"}` with header
`x-cyber-labirinto-signature: sha256=<hmac>`. Prometheus text is available from
`metricsText(engine, { tarpit_active: pool.size })`.

## What is inside the maze?

`GET /` on a tarpitted client returns a believable SaaS back-office. Recognised
paths (all generated on the fly, all `200 OK` unless noted):

| Path | What the bot gets |
|---|---|
| `/`, `/dashboard` | Fake overview: MRR, customers, activity, links |
| `/admin/users`, `/admin/users/:id` | Endless customer tables, profiles, sessions, API keys |
| `/login` (POST) | "Invalid email or password. N attempts remaining" + fake security events |
| `/forgot` (POST) → `/email/preview` | Fake reset flow with a trap link |
| `/settings`, `/billing` | Fake API keys (`ak_live_…`), invoices, card •••• 4242 |
| `/files`, `/logs` | File manager, live log tail with auto-refresh |
| `/search` | Infinite search results and cursors |
| `/api/v1/*` | Fake JSON API: users list with endless `next_cursor`, keys, auth token, health, search, `202 queued` on POST |
| `/export/users.csv`, `/export/invoices.csv`, `/api/v1/export` | **Endless paced streams** (CSV / NDJSON) until caps |
| `/backup-*.zip`, `*.sql` | Endless fake SQL dump with fake users and API keys |
| `/.env`, `/.git/config` | Plausible secrets: `sk_live_…`, `AKIA…`, `whsec_…`, DB/SMTP/JWT secrets |
| `/wp-login.php`, `/xmlrpc.php`, `/wp-json/wp/v2/users` | WordPress decoys |
| `/robots.txt` → `/sitemap-*.xml` | Disallowed "secret" paths, infinite sitemap index/urlset chain |
| `/feed.xml` | Infinite RSS with `rel="next"` |
| `<trapPrefix>check`, `<trapPrefix>poll` (default `/_xxxxx/…`) | Endless "Checking your browser" fake challenge, monotonic progress |
| Unknown paths | Fake 404 page with search and popular links |
| POST/PUT/PATCH/DELETE | "Processing request… queued job_…" with auto-refresh |

Every HTML page ends with one invisible honeypot link (varied text/style, no
comments). Every issued API key, cloud secret or password is registered as a
honeytoken: if the bot ever *uses* it, the next request is blocked immediately.

**Randomness & determinism:** content comes from a PRNG keyed by
(`secret`, opaque `botId`, URL, cursor) — a 128-bit random secret per deployment
means the seed cannot be learned or replayed from the outside, while a bot that
refetches a URL sees the same data and page numbers/totals stay coherent. Cursors
look like `2.k3J9xQ2aBc` (page number + keyed tag); sitemap/RSS chains and trap
links are keyed too. The trap namespace itself is derived from the secret, so a
bot cannot hardcode `/__cl/` anymore. Brands are combinatorial, emails use
fictional or consumer domains (no email is ever sent) and IPs come from RFC 5737
ranges.

## Performance

Run `npm run bench` (Node 24, single core, container):

| Operation | Throughput |
|---|---|
| Detect: human navigation | **~238,000 ops/s** |
| Detect: blocked bot (fast path) | **~756,000 ops/s** |
| Detect: bot probe (`curl` + `/.env`) | **~38,500 ops/s** |
| Render a fake maze page (random, ~5–10 KB) | **~8,000 pages/s** |
| Generate an infinite stream chunk | **~78,000 chunks/s** |

Heap after 650k mixed operations: ~39 MB. The tarpit uses **one timer** for all
active connections, one small buffer per connection, and a global byte budget.
A trapped bot receives at most `chunkSize` bytes per tick, so thousands of them
cost less than a single busy loop.

## Deployment notes

- **Behind a proxy / CDN** — set `trustProxy: 1` (number of trusted proxies) so
  the client IP is read from `X-Forwarded-For` from the right. The Fetch adapter
  reads `CF-Connecting-IP`, `X-Real-IP`, then the first `X-Forwarded-For` entry.
- **Stable secret** — set `secret` via env so several instances derive the same
  `botId` and brand for a client. Without it a random per-process secret is used.
- **Start in shadow mode** — `mode: 'monitor'` logs what *would* happen; watch
  events for a day, then switch to `enforce`.
- **Allow your API clients** — `allow: (info) => info.headers['x-api-key'] === '…'`
  or `ignorePaths` for webhooks/health checks.
- **Fail-open** — any internal error in detection/injection lets the real
  request through; reporting errors are swallowed.
- **TLS/proxy timeouts** — slow streams live up to `maxDurationMs` (10 min);
  raise proxy read timeouts accordingly (see the Nginx example).
- **Multiple instances** — the store is in-memory per process. That is fine for
  a tarpit (losing a score just delays escalation); use sticky sessions or an
  external store if you need shared state. No Redis requirement.
- **Kubernetes / Docker** — see [docs/deployment.md](docs/deployment.md).

## Comparison

See [docs/comparison.md](docs/comparison.md) for the detailed table. Short
version: Cyber Labirinto is not a WAF, not a CAPTCHA and not a TCP tarpit. It is
an **HTTP deception layer** that plugs into your app or sits in front of it,
returns believable fake SaaS content with infinite depth, and keeps resource
usage flat while the bot wastes its own budget.

## Safety, ethics, limits

- Run it on systems you own or are authorised to protect. See [SECURITY.md](SECURITY.md).
- Do not use it to trap humans on purpose, verified good crawlers, or to cause
  damage. Resource limits are on by default; keep them on.
- A determined bot with a real browser, residential IPs and human-like pacing
  can stay below thresholds — that is expected, and `strict`/`paranoid` presets
  plus `verifyBot` and allowlist hooks help. Nothing here is a silver bullet.
- The maze is **deception**: never route legitimate customers into it. Start in
  monitor mode, watch the events, and keep an `allow` hook for API partners.
- See [docs/threat-model.md](docs/threat-model.md) for bypasses, fail-open
  behaviour, privacy and legal notes.

## Roadmap

- [ ] Shared external store adapter (Redis) for multi-instance deployments
- [ ] gRPC / Envoy filter example
- [ ] Additional fake page generators (GraphQL, WebSocket decoys)
- [ ] Go adapter
- [ ] Signed bot-pass cookie (JS proof) for human verification
- [ ] Typed SDK helpers for Cloudflare Durable Objects

Ideas and PRs are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## Testing — what is actually verified

Every claim below is executed in CI on each push (see `.github/workflows/ci.yml`).
Jobs marked *local* were also run in the development sandbox for this release.

| Area | How it is tested | Where |
|---|---|---|
| JS core (detector, decayed scoring, policy, store, labyrinth, keyed PRNG determinism, coherence, sealed honeytokens cross-instance, secret-derived trap prefix, static/asset burst safety, per-deployment variant, rules sync) | 92 Node tests (`node --test`) | Node 18 / 20 / 22 / 24 (CI) |
| Node adapter: raw `http`, Connect/Express middleware, honeypot injector (`writeHead`, gzip, oversized, chunked), 429, blackhole, tarpit block mode, 40 concurrent bounded streams, metrics | real localhost HTTP servers | Node matrix |
| **Express 5** and **Fastify 5** | real frameworks, real requests over localhost | Node matrix |
| Fetch adapter | Node `Request`/`Response`/`ReadableStream` tests, then **real Bun 1.x and Deno 2.x servers** (`test-fixtures/*-server.ts`, HTTP requests against the running runtime) | Bun + Deno job |
| Reverse proxy: HTTP passthrough, bodies, XFF, injection, trap, streams, health, token-protected metrics, **WebSocket upgrade** (pass + blocked), clean shutdown | real upstream + raw sockets | Node matrix |
| CLI: `version`, `help`, argument errors, `proxy` and `demo` spawned as child processes (login flow, trap escalation, stats) | process spawn + HTTP | Node matrix |
| Reporter: JSONL ordering, webhook batching, HMAC-SHA256 signature, retry after 500, queue drop, unreachable endpoint | local HTTP server | Node matrix |
| Dockerfile contract: the COPY set is enough to run the proxy from an image-like directory | temp dir + spawned CLI | Node matrix + local |
| Docker image | real `docker build` + container run + health/human/bot checks | CI `docker` job |
| Python core + ASGI/WSGI middleware (honeypot injection on both, streams, blackhole, tarpit block mode, sealed credentials, asset-burst safety) | 30 pytest tests | Python 3.9 / 3.12 (CI) |
| Python with **real FastAPI, Starlette, Flask, Django** (ASGI + WSGI) | real apps called through their ASGI/WSGI entry points | Python matrix |
| OpenResty Lua script | functional tests on an embedded Lua runtime with a mocked `ngx` API (scoring, tarpit, honeytoken, AI crawlers, shared-dict block + expiry) + `luajit -bl` syntax check | Python matrix (lupa) + CI `integrations` job |
| Nginx example config | `nginx -t` with a temporary wrapper config | CI `integrations` job |
| TypeScript examples (`deno`, `bun`, `nextjs`, fixtures) | `bun build --no-bundle` syntax check; Bun/Deno fixtures are executed | CI `runtimes` |
| Rules & fake data parity JS ↔ Python | equality assertions in both suites | both |
| Lint | JS/TS syntax, JSON, shell (`bash -n`), Python AST, rules sync | every Node job |

Coverage of `src/` (Node 24, `--experimental-test-coverage`, generated rule
files excluded): **95.8% lines, 84.3% branches, 89.7% functions**; CI fails
below 90 / 75 / 85.

**Not covered end-to-end (stated honestly):**
- Cloudflare Workers runtime: the Worker example is a thin glue layer over the
  Fetch adapter, which is tested on Node, Bun and Deno, but the example is not
  executed inside `workerd`.
- Next.js runtime: `examples/nextjs/middleware.ts` is syntax-checked only.
- Live OpenResty/Nginx serving real traffic: config is validated with `nginx -t`,
  Lua logic is functionally tested against a mocked `ngx`; no OpenResty E2E.
- Soak/load testing at internet scale: only the 40-concurrent-stream bound test
  and the micro-benchmarks exist.

```bash
npm test                  # 92 tests (Node 18+)
npm run test:coverage     # coverage report for src/
npm run lint              # syntax JS/TS/JSON/SH/PY + rules sync
npm run check:integrations # nginx -t, luajit, TypeScript examples
npm run bench             # micro-benchmarks
npm run demo              # fake SaaS demo on :8099
npm run test:python       # 30 tests (pip install pytest fastapi starlette flask django lupa)
node scripts/build-rules.mjs  # regenerate JS/Python copies of rules
```


## License

MIT — see [LICENSE](LICENSE).

<p align="center"><sub>Built with zero dependencies, one timer and a lot of fake invoices.</sub></p>
