# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versioning: [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Nothing yet.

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
