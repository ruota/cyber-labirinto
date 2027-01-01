# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versioning: [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added (launch prep)
- Repository URLs point to `ruota/cyber-labirinto` (package.json, pyproject,
  README badges, CONTRIBUTING).
- Raster social assets generated from the SVG sources:
  `assets/social-card.png` (1200×630), `assets/logo.png`, `assets/demo.png`,
  `assets/demo.gif` (animated terminal), reproducible with
  `scripts/make-social-assets.py` (rsvg-convert + Pillow, dev-only).
- `docs/launch.md`: push command, GitHub metadata/topics, release notes,
  npm/PyPI publish steps, post drafts.

### Changed (anti-fingerprinting)
- **Keyed deterministic content**: pages, cursors, sitemap/RSS tokens and trap
  links now derive from a PRNG keyed by (deployment secret, opaque botId, URL,
  cursor) instead of fresh per-request entropy. Still unpredictable from outside
  (128-bit secret, no public seed, secret/botId never in output), but refetching
  a URL returns the same page and pagination/totals stay coherent
  (`Showing 26–50 of …`, cursor `2.<keyed tag>`), which removes the strongest
  "generated content" tell.
- **Secret-derived trap namespace**: `trapPrefix` now defaults to
  `'/_' + token(secret,'trapPrefix')[:5] + '/'` (overridable); honeypot markup
  varies text/style/rel per bot/page and no longer ships a fixed comment or
  class signature. Legacy `clh_…` credentials are still detected.
- **Realistic unmarked credentials + registry**: maze issues `sk_live_…`,
  `AKIA…`, 40-char AWS secrets, `whsec_…`, DB/JWT/SMTP passwords, `ak_live_…` API
  keys and `rt_…` refresh tokens with no marker; each is hashed into a bounded
  registry (100k entries, 24 h TTL, JS + Python) and any reuse in
  Authorization/X-Api-Key/Cookie/query/path triggers `credential.reuse` (150).
- **Coherent state**: login attempts decrement to lockout, job progress advances,
  "Checking your browser" polls move forward monotonically with a draining queue,
  dates are relative to today, brands are combinatorial (prefix+suffix), email
  domains are fictional/consumer instead of `.example`.
- **Lower profile**: `serverHeader` now defaults to `null` (your stack's header
  is left alone), page delay is uniformly jittered, stream pacing is jittered
  (`pacingJitter`, 0.3 in adapters), the check page uses a fresh Ray ID per
  request.
- **Opt-in identity cookie** (`identityCookie: false`): a first-party
  `cl_sid` cookie (`HttpOnly; SameSite=Lax`, 24 h) makes the identity survive IP
  rotation for cookie-keeping clients; wired through Node/Express, Fastify,
  proxy and Fetch adapters.
- Python adapter updated for parity (deterministic keyed content, derived trap
  prefix, realistic credentials + registry, coherent login/poll/job state,
  jittered pacing) except `identityCookie`/`serverHeader` (Node/Fetch only).

### Fixed (P0 review)
- **Human false positives (asset burst / NAT)**: static subresources
  (`.js/.css/images/fonts/...`) no longer feed velocity, timing, path-diversity
  or no-cookie signals, `OPTIONS` preflights are not penalised for missing
  cookies, and 404 ratios ignore asset paths (`recordResponse(botId, status,
  path)`; wired through Node/Fastify/proxy/Fetch and Python). A browser loading
  50 assets behind NAT stays at score 0; probes on `.zip`/`.sql` assets are still
  detected by path rules.
- **Registry flood**: export streams no longer register generated credentials
  (a 2 MB CSV would have evicted everything else). Credentials are now sealed
  with a keyed tag (`keyedTag`/`verifyTag`, JS + Python): any instance sharing
  the deployment secret verifies reuse statelessly; the bounded registry stays
  as a fast path only.
- **TarpitPool starvation**: the tick now walks a snapshot with a rotating
  cursor, so with a tight budget every connection gets bytes (round-robin
  across ticks) instead of only the first few.
- **Shared deployment fingerprint**: accent colour, version string and workspace
  name are derived from the secret (`buildCss`, `version`, `workspaceFor`);
  "Acme Workspace" and "v4.12.3" are no longer constants.
- Python adapter parity for the above (subresource handling, sealed credentials,
  stream non-registration, per-deployment CSS/version/workspace).
- Tests: 92 JS + 30 Python (asset burst/NAT, preflight, 404 on assets, static
  probe, cross-instance credential reuse, stream no-flood, pool fairness,
  per-deployment variant).

### Added
- Test suite grown from 66 JS + 15 Python to **92 JS + 30 Python** tests:
  - `Reporter`: JSONL ordering, webhook batching, HMAC-SHA256 signature, retry,
    queue drop, unreachable endpoint.
  - CLI: `version`/`help`/argument errors, spawned `proxy` and `demo` processes.
  - `blockMode: 'tarpit'` (blocked bots keep receiving fake pages, no 429).
  - Reverse proxy: WebSocket upgrade pass-through, blocked-upgrade drop, clean
    socket teardown; built-in health/metrics covered.
  - Node adapter: 40 concurrent tarpit streams stay within the global byte
    budget and are cleaned up.
  - Real runtime smokes: Bun and Deno servers run the Fetch adapter
    (`test/runtimes.test.js`, `test-fixtures/`).
  - Dockerfile contract test (image file set runs the proxy) + real
    `docker build`/container smoke in CI.
  - Python: real FastAPI, Starlette, Flask and Django (ASGI + WSGI) tests;
    WSGI honeypot injection implemented (parity with ASGI/Node); tarpit block
    mode test.
  - Lua OpenResty script: functional tests on an embedded Lua runtime with a
    mocked `ngx` (honeytoken, probes, trap namespace, AI crawlers, shared-dict
    block + expiry) and `luajit -bl` syntax check.
  - `scripts/check-integrations.sh`: `nginx -t` on the example config, Lua
    syntax, TypeScript example syntax; lint now also covers `.sh`, `.py` and
    `.ts` (Node >= 23 type-stripping check).
  - Coverage script (`npm run test:coverage`): 95.7% lines / 83.4% branches /
    89.2% functions on `src/`, enforced in CI (90/75/85).
  - CI: Bun + Deno jobs, Docker build + container smoke, nginx/Lua integration
    job, Python matrix installs real frameworks + lupa.
- Detection: explicit `ua.ai_crawler` signal (GPTBot, ClaudeBot, CCBot,
  Bytespider, PerplexityBot, Amazonbot, Applebot-Extended, Meta-ExternalAgent,
  ...) weight 25; `Applebot-Extended` excluded from verified good bots.
- Python package README + PyPI metadata; terminal demo image in READMEs.

### Fixed
- Reporter: JSONL appends are serialised (event order preserved on disk) and
  `close()` now waits for pending file writes; `appendFile` from
  `node:fs/promises`.
- Proxy: WebSocket upgrades now tear down both sockets on `close`/`error`/`end`
  (half-open HTTP server sockets previously leaked and blocked shutdown).
- Lua script: `string.format` on a template containing `%` no longer crashes
  (placeholder substitution); expired blocks no longer re-block forever (strike
  counter resets after the window); AI crawler signal added for parity.
- Python: good-bot fast path returned a dict without `hard` (KeyError).
- Dockerfile: `PORT`/`UPSTREAM` env vars are honoured by the default command.

## [0.1.0] — 2026-01-01

Initial release.

### Added

- **Core (JS, zero dependencies, ESM, edge-portable)**
  - `Engine`: identity (keyed hash of IP+UA), rolling behaviour counters,
    decayed suspicion scoring, policy with `pass` / `monitor` / `tarpit` /
    `block`, shadow mode (`mode: 'monitor'`), allowlists and path scoping.
  - `Detector`: honeytoken credentials (`clh_`), trap namespace, vulnerability
    path probes, automation User-Agents, browser/header contradictions,
    velocity, robotic timing, 404 ratio, path diversity; rules shared in
    `rules/detection.json`.
  - `BoundedStore`: LRU + TTL in-memory store with hard `maxEntries` cap.
  - `Labyrinth`: CSPRNG-random fake SaaS on every request — dashboard,
    customers, user detail, login failures, password reset flow, email
    preview, settings with `clh_` API keys, billing, files, logs, search,
    processing jobs, JSON API with endless `next_cursor`, `.env` / `.git`
    decoys with fake cloud credentials, WordPress/XML-RPC decoys, robots.txt,
    infinite sitemap index/urlset chains, infinite RSS, endless "Checking your
    browser" challenge, fake 404, infinite CSV/NDJSON/SQL streams.
  - Honeypot snippet: invisible trap link + HTML comment, random trap tokens.
  - `Reporter`: JSONL file, batched HMAC-SHA256-signed webhook with retries and
    bounded queue, Prometheus text metrics.
- **Adapters**
  - Node: Express/Connect middleware, raw http handler, HTML honeypot injector
    (writeHead/chunked/compressed/oversized safe), `TarpitPool` single-timer
    scheduler with global token-bucket bandwidth and per-connection caps.
  - Fetch (Cloudflare Workers, Deno, Bun, Next.js): `inspect`/`respond`/`wrap`/
    `fetch`, paced `ReadableStream` tarpit, edge-safe (no Node imports).
  - Fastify 5 plugin (`onRequest` + hijack).
  - Standalone reverse proxy for any stack, HTTP + WebSocket pass-through,
    built-in `/__labirinto/health` and token-protected Prometheus metrics.
- **Python adapter** (`cyberlabirinto`, stdlib only)
  - ASGI middleware (streaming, disconnect-aware, honeypot injection) and WSGI
    middleware; shared `rules.json`/`fake_data.json`; detector/scoring parity.
- **Integrations**
  - Nginx `map`/`limit_req` example + OpenResty Lua subset (tarpit, honeytoken,
    shared-dict block).
  - Dockerfile, examples for Express, Fastify, Cloudflare Workers, Next.js,
    Deno, Bun, FastAPI, Flask and Django notes.
- **CLI**: `cyber-labirinto demo | proxy | bench | version`.
- **Tests**: 66 Node tests (detector, labyrinth, store, tarpit pool, Node/Fetch/
  proxy adapters, real Express 5 + Fastify 5 integration), 15 pytest tests
  (detector, randomness, ASGI, WSGI, rules sync).
- **Docs**: README (EN/IT), architecture, threat model, deployment,
  comparison, security policy, contributing, code of conduct.
- **Benchmarks**: `npm run bench` (≈238k human detections/s, ≈756k blocked fast
  path/s, ≈8k fake pages/s, ≈78k stream chunks/s on Node 24, single core).
