# Threat model, limitations and safety

Cyber Labirinto is a **defensive deception** layer. This document describes what
it protects against, what it does **not** protect against, and the safety
properties you should keep enabled.

## In scope

- Opportunistic scrapers, content harvesters, LLM-training crawlers that ignore
  `robots.txt`, vulnerability scanners (`.env`, `.git`, `wp-login`, …), credential
  stuffing using previously leaked secrets, naive API enumerators.
- Bots that reuse credentials harvested from the labyrinth's `.env` or fake API
  keys (`clh_` marker) — detected on first reuse.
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
| Fake data only | emails use `.example`, IPs use RFC 5737 ranges, card numbers are fake (`4242…`), credentials are syntactically fake |
| No outbound amplification | the tarpit never sends more than the configured budget; webhooks are bounded and signed |
| No hidden persistence | nothing is written except optional `logFile`; records expire after `ttlMs` |
| Humans can be excluded | `allow`, `ignorePaths`, `protectPaths`, `mode: 'monitor'`, `allowVerifiedBots` |

## Privacy

- `botId = base62(cyrb53(secret, "bot", ip, ua))` — a keyed non-cryptographic
  hash. It is stable per client but not reversible without the secret.
- The store holds only suspicion score, timestamps, hashed paths and counters.
- Events are throttled (max 1 per bot per 5 s per action) and truncated (path 200
  chars, UA 160 chars).
- Webhook payloads are signed with HMAC-SHA256; verify the
  `x-cyber-labirinto-signature` header before trusting them.

## Rand storm / seed inference

All client-visible content is generated from OS entropy per request. Trap links,
cursors and sitemap tokens are random base62 strings (unbiased sampling from
`crypto.getRandomValues`, `secrets` in Python). There is no seed, counter or
server-side map to reverse. The fake brand is derived from the opaque `botId`
and is not exposed in a reversible way.

## Honeytoken design

- Invisible trap links are injected into real HTML responses only when
  `injectHoneypots` is on (default) and the response is small, uncompressed and
  HTML. They are hidden off-screen, `aria-hidden`, `tabindex="-1"`,
  `rel="nofollow"` so humans and screen readers do not follow them.
- Any request to `/__cl/…` is treated as a bot signal; `clh_`-prefixed strings in
  URL, query, Authorization, Cookie, X-Api-Key or Referer are treated as
  honeytoken reuse (weight 150 → immediate block).
- The prefix `clh_` is reserved: never issue real credentials with that prefix.

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
