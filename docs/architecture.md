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
| `python/cyberlabirinto/hash.py` | `cyrb53`, keyed tokens, CSPRNG ids for secrets/cookies, seeded PRNG. |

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

The walk uses a snapshot of the entries and a rotating cursor: when the budget
only allows a few writes per tick, the next tick resumes where the previous one
stopped, so no connection is starved (round-robin fairness).

Memory per connection is one chunk string (≤ chunk size) plus the entry object.
The timer is `unref()`'d and stops itself when no entries remain.

## Why a keyed PRNG (not fresh entropy, not a public seed)

Two earlier designs were worse:

1. `hash(public-seed, path)` → a bot could refetch a URL, see identical content
   and potentially infer structure.
2. fresh CSPRNG entropy per request → refetching a URL gave *different* data,
   which is itself a strong tell that content is generated.

The current design keys the PRNG with `(secret, opaque botId, URL, cursor)`:

- **Unpredictable from outside**: `secret` is 128 bits of OS entropy per
  deployment; `botId` is a keyed hash of the client and never sent to it. There
  is no public seed to learn or replay.
- **Stable on refetch**: the same URL from the same bot yields the same page,
  which is what a real SaaS does.
- **Coherent pagination**: cursors are `page.keyedTag` (e.g. `2.k3J9xQ2aBc`), so
  page numbers advance, totals are derived from a per-bot metadata key and do not
  jump, and stream chunks are reproducible per bot/cursor.
- **Stateful procedures**: login attempts, poll progress and job progress live in
  a tiny bounded `rec.maze` object (part of the decaying record) and therefore
  advance monotonically across requests.
- **Unlinkable**: different bots, different cursors and different deployments
  produce unrelated content; `secret` and `botId` never appear in output.
- **Per-deployment look**: accent colour, version string and workspace name are
  derived from the secret, so two installations do not share a visual identity.

The PRNG (sfc32 seeded via `cyrb53`) is not a cryptographic cipher; it is used
for deception, not secrecy of data. An attacker who does not know the secret
cannot compute the stream for a chosen `(bot, URL)`.

Deterministic by design, therefore: page data, cursors, sitemap/RSS tokens,
trap links, fake brand/domain, credential values (registered in the honeytoken
registry). Non-deterministic by design: page-delay jitter, stream pacing jitter,
the Ray ID on the check page, and `Set-Cookie` values issued for `identityCookie`.

### Honeytoken registry

Issued credentials (`ak_live_…`, `sk_live_…`, `AKIA…`, 40-char AWS secrets, DB and
SMTP passwords, JWT secrets, webhook secrets) carry no marker. They are **sealed**
with an 8-char keyed tag appended to the random body (`keyedTag`/`verifyTag`,
JS and Python): the value looks like uniform random characters of the right
alphabet, and any instance that shares the deployment secret can verify it
without shared state. On every inspected request the engine extracts candidate
tokens from Authorization, X-Api-Key, cookies, query values and path segments:
a registry hit (bounded LRU, 100k, 24 h TTL — fast path only) or a valid seal
is `credential.reuse` (weight 150 → immediate block). Streams do not register
secrets (a 2 MB export would flood the cache); their sealed keys still verify
statelessly. Legacy `clh_` prefixed strings are still matched for operators who
use that convention.

### Trap namespace and markup

`trapPrefix` defaults to `'/_' + token(secret, 'trapPrefix').slice(0, 5) + '/'`
(per deployment, e.g. `/_k3J9x/`), overridable. Trap links are
`<prefix>t/<keyed id>`; the injected anchor varies its text, style and `rel`
deterministically per bot/page and has no HTML comment or class signature.

## Fail-open and boundedness

- Adapter catches any inspection error and calls `next()` / proxies upstream.
- Honeypot injector wraps all logic in `try/catch`; on any anomaly it restores
  the original `write`/`end` and flushes untouched bytes.
- Reporter errors are swallowed; webhook queue drops oldest events when full.
- Store cap evicts LRU records; arrays inside records are bounded (12 times, 20
  paths); page bodies are capped by construction; streams are capped by bytes
  and duration; concurrent tarpits are capped and overflow gets `503`.
- Static subresources and `OPTIONS` preflights are excluded from velocity,
  timing, path-diversity and 404-ratio counters, so real browsers (even behind
  NAT, with dozens of assets per page) do not accumulate score. Probe and
  honeytoken checks still run on every path.
