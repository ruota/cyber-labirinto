# Threat model, limitations and safety

Cyber Labirinto is a **defensive deception** layer. This document describes what
it protects against, what it does **not** protect against, and the safety
properties you should keep enabled.

## In scope

- Opportunistic scrapers, content harvesters, LLM-training crawlers that ignore
  `robots.txt`, vulnerability scanners (`.env`, `.git`, `wp-login`, …), credential
  stuffing using previously leaked secrets, naive API enumerators.
- Bots that reuse credentials harvested from the labyrinth's `.env`, API keys,
  cloud secrets or DB/JWT/SMTP passwords — realistic-looking, unmarked values
  registered in a bounded honeytoken registry; detected on first reuse.
- Wasting a bot's time and quota with believable fake data so scraped datasets
  are polluted and the bot keeps retrying the maze instead of your app.

## Out of scope / limitations

- **A determined adversary** with a real browser, residential/mobile IP pools and
  human-like pacing can stay under thresholds. Detection is heuristic, not
  proof-of-humanness. Use the `strict`/`paranoid` presets, `verifyBot`, an
  `allow` hook for known API clients, or combine with network-level controls.
- **Distributed bots that rotate IP + UA** get a fresh `botId` per identity.
  Shared state would be needed to correlate them; the in-memory store is
  per-process by design.
- **DDoS / volumetric attacks** are not mitigated here. The tarpit bounds its own
  resource usage (concurrency, bytes/s, duration, memory), but connection
  acceptance and TLS are the job of your edge/proxy.
- **Good bots**: declared search engine and uptime UAs are allowed unless they
  probe sensitive paths or `verifyBot` rejects them. Without reverse-DNS
  verification a malicious bot can claim to be Googlebot and be allowed until it
  misbehaves. Provide `verifyBot` if this matters to you.
- **API-only clients** look like `curl`/Python by definition. Use `allow` (API
  key header), `ignorePaths`, or start with `mode: 'monitor'` to build a policy.
- **Legal**: tarpitting is an active-defense technique whose acceptability varies
  by jurisdiction and by what you do with logs. Do not trap humans on purpose,
  do not cause damage, keep caps enabled, and consult counsel for your context.

## Safety properties (all enabled by default)

| Property | Mechanism |
|---|---|
| Bounded memory | `maxEntries` 50 000 LRU+TTL; bounded per-record arrays; 1 chunk per connection |
| Bounded CPU | one timer for all tarpits; regex rules without catastrophic backtracking; O(1) counters; lazy generators |
| Bounded bandwidth | global `bytesPerSecond` token bucket; per-connection `maxBytesPerStream`; `maxConcurrent` |
| Bounded time | per-connection `maxDurationMs`; page delay bounded; block duration capped at `blockMaxMs` |
| Fail-open | adapter catches errors and forwards the request; injector restores original stream on any problem |
| No raw PII by default | events contain `botId` (keyed hash), not the IP; set `includeIp: true` to opt in |
| Fake data only | emails use fictional or consumer domains (no email is ever sent), IPs use RFC 5737 ranges, card numbers are fake (`4242…`), credentials are synthetic and never valid |
| No outbound amplification | the tarpit never sends more than the configured budget; webhooks are bounded and signed |
| No hidden persistence | nothing is written except optional `logFile`; records expire after `ttlMs` |
| Human-safe defaults | static subresources and `OPTIONS` preflights do not feed velocity/timing/404/no-cookie signals; probes still detected |
| Humans can be excluded | `allow`, `ignorePaths`, `protectPaths`, `mode: 'monitor'`, `allowVerifiedBots` |

## Privacy

- `botId = base62(cyrb53(secret, "bot", ip, ua))` — a keyed non-cryptographic
  hash. It is stable per client but not reversible without the secret.
- The store holds only suspicion score, timestamps, hashed paths and counters.
- Events are throttled (max 1 per bot per 5 s per action) and truncated (path 200
  chars, UA 160 chars).
- Webhook payloads are signed with HMAC-SHA256; verify the
  `x-cyber-labirinto-signature` header before trusting them.

## Seed inference and fingerprinting

Client-visible content comes from a PRNG keyed by `(secret, opaque botId, URL,
cursor)`. The secret is 128 bits of OS entropy per deployment (set it explicitly
for multi-instance consistency); the bot never sees the secret or its own
`botId`. Refetching a URL returns the same page and pagination stays coherent,
so the maze behaves like a real app. The PRNG is not a cryptographic cipher: it
is deception, not a confidentiality boundary. Timing is jittered, `Server`
headers are left untouched unless `serverHeader` is set, and the trap namespace
is secret-derived.

Known remaining tells (honest list): a bot that already knows this
implementation can still look for the *shape* of the hidden anchor, for polls
that never complete, for synthetic names/companies, or simply avoid invisible
links and stay under thresholds. The template *structure* is still shared
between deployments (only accent colour, version, workspace, brands and domains
vary); per-deployment content packs are the next step. Fresh per-request randomness was deliberately
removed because it was a stronger tell than determinism. `identityCookie: true`
adds a first-party cookie so IP rotation with a shared cookie jar does not reset
the score; it is opt-in for privacy reasons and sets `HttpOnly; SameSite=Lax`.

## Honeytoken design

- Invisible trap links are injected into real HTML responses only when
  `injectHoneypots` is on (default) and the response is small, uncompressed and
  HTML. Markup varies per bot/page (text, style, `rel`); links are hidden
  off-screen, `aria-hidden`, `tabindex="-1"`, `rel="nofollow"` so humans and
  screen readers do not follow them. There is no comment or class signature.
- The trap namespace is derived from the deployment secret by default
  (`/_xxxxx/`), configurable via `trapPrefix`. Any request under it is a bot
  signal (weight 80).
- Credentials issued by the maze are realistic and **unmarked**; they are sealed
  with an 8-char keyed tag, so reuse is detected by any instance sharing the
  secret without shared state (the bounded registry is only a fast path; streams
  never register). Wherever a token appears — Authorization, X-Api-Key, cookies,
  query values, path segments — it is `credential.reuse`, weight 150 → immediate
  block. Legacy `clh_` tokens are also matched by the detector; keep `clh_`
  reserved if you use that convention yourself.
- Static subresources and `OPTIONS` preflights are not counted as bot behaviour
  (they are still inspected for probes/honeytokens). This is what keeps a normal
  browser loading dozens of assets — or several humans behind one NAT — at
  score 0.

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
