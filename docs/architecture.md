# Architecture

Cyber Labirinto is split into a portable core and thin platform adapters.

```
rules/detection.json ──► src/core/rules.generated.js ──► Detector
rules/fake_data.json ──► src/core/labyrinth/fake_data.generated.js ──► data generators
                     └─► python/cyberlabirinto/{rules,fake_data}.json

                       ┌─────────────────────────────────────────────┐
  request ──► adapter  │ Engine.inspect(info)                        │
 (Node / Fetch /       │  ├─ allowlists / ignorePaths / protectPaths  │
  Python / Lua)        │  ├─ botId = keyed hash(ip, ua)              │
                       │  ├─ BoundedStore (LRU + TTL)                 │
                       │  ├─ rolling behaviour counters               │
                       │  ├─ Detector (rules, O(#rules), no backtrack)│
                       │  ├─ decayed score                           │
                       │  ├─ decide() → pass|monitor|tarpit|block    │
                       │  ├─ Labyrinth.respond() (only when tarpit)  │
                       │  └─ emit event (throttled)                  │
                       └─────────────────────────────────────────────┘
                                     │
              ┌──────────────────────┼────────────────────────────┐
              ▼                      ▼                            ▼
        pass / monitor          tarpit page                 tarpit stream
    adapter runs the app,    delayed write of a         TarpitPool (Node) or
    wraps HTML to inject     random fake page /       ReadableStream (Fetch) or
    the honeypot snippet     JSON (bounded size)       asyncio generator (Python)
```

## Modules (JS)

| File | Responsibility |
|---|---|
| `src/core/engine.js` | Orchestrator. Updates rolling stats, calls detector/policy, builds the response descriptor. Synchronous and portable (no Node APIs). |
| `src/core/detector.js` | Compiles `rules/detection.json`, evaluates heuristics in cheapest-first order, short-circuits on honeytoken hits. |
| `src/core/policy.js` | Pure escalation function: thresholds, shadow mode, exponential block backoff. |
| `src/core/store.js` | `Map`-based LRU + TTL store with hard `maxEntries`; periodic unref'd sweep. |
| `src/core/hash.js` | `cyrb53` keyed hash, base62 tokens, sfc32 PRNG seeded by OS entropy, unbiased `randomId` from `crypto.getRandomValues`. |
| `src/core/labyrinth/*` | Procedural fake SaaS: data generators, HTML layout, page renderers, infinite streams, router. |
| `src/core/reporter.js` | JSONL file, batched HMAC-signed webhook, Prometheus text metrics. Node-only. |
| `src/adapters/node.js` | Express/Connect middleware, raw http handler, HTML honeypot injector (handles `writeHead`, chunked, compressed, oversized). |
| `src/adapters/tarpit.js` | Single-timer tarpit scheduler with a global token bucket and per-connection caps. |
| `src/adapters/fetch.js` | Web Fetch adapter: `inspect` / `respond` / `wrap` / `fetch`, `ReadableStream` tarpit. Edge-safe. |
| `src/adapters/fastify.js` | Fastify `onRequest` hook using `reply.hijack()`. |
| `src/adapters/proxy.js` | Standalone reverse proxy with HTTP/WebSocket pass-through and injection. |
| `src/adapters/proxy.js` + `src/cli.js` | CLI: `demo`, `proxy`, `bench`, `version`. |

## Modules (Python)

| File | Responsibility |
|---|---|
| `python/cyberlabirinto/core.py` | Detector, scoring, policy, LRU+TTL store, `Labirinto.inspect()`. Mirrors the JS weights from the shared JSON. |
| `python/cyberlabirinto/labyrinth.py` | Fake data + page renderers + infinite stream generators (CSV/NDJSON). |
| `python/cyberlabirinto/middleware.py` | ASGI middleware (streaming via async generator, disconnect-aware, honeypot injection) and WSGI middleware (generator streaming). |
| `python/cyberlabirinto/hash.py` | `cyrb53`, tokens, CSPRNG ids, seeded PRNG. |

## Why one timer?

The Node tarpit must hold potentially thousands of slow connections without
spawning thousands of timers or busy loops. `TarpitPool` keeps a flat array of
entries and one `setInterval(tickMs)`. Each tick:

1. refills a token bucket (`bytesPerSecond * dt`, burst capped at 2 ticks);
2. walks entries round-robin, slicing at most `chunkSize` bytes per entry;
3. pulls the next chunk from a lazy generator only when needed;
4. writes to the socket, pauses the entry on backpressure (`write()` returns
   `false`), resumes on `drain`, removes on `close`, and finishes at `maxBytes`
   or deadline.

Memory per connection is one chunk string (≤ chunk size) plus the entry object.
The timer is `unref()`'d and stops itself when no entries remain.

## Why randomness, not determinism?

An earlier design derived pages from `hash(secret, botId, path, cursor)`. That
would let a bot detect the maze by requesting the same URL twice (identical
content) or potentially infer structure. The current design seeds every request
from fresh CSPRNG entropy: pages never repeat, cursors and trap tokens are
unpredictable, and there is no seed to learn. Cursors are opaque random strings;
no server-side state is required to follow the infinite chain because *any*
cursor yields a valid, fresh page.

The only deterministic values are:

- `botId` — keyed hash of client IP + UA (opaque, never sent to the client);
- fake "brand" — derived from `botId` so a tenant keeps a consistent name across
  pages, still unguessable and not linkable to the maze.

## Fail-open and boundedness

- Adapter catches any inspection error and calls `next()` / proxies upstream.
- Honeypot injector wraps all logic in `try/catch`; on any anomaly it restores
  the original `write`/`end` and flushes untouched bytes.
- Reporter errors are swallowed; webhook queue drops oldest events when full.
- Store cap evicts LRU records; arrays inside records are bounded (12 times, 20
  paths); page bodies are capped by construction; streams are capped by bytes
  and duration; concurrent tarpits are capped and overflow gets `503`.
