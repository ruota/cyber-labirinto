# Comparison with related projects

The anti-bot space has excellent tools. Cyber Labirinto is not a replacement for
all of them; it targets a specific gap: **HTTP-level deception as a library that
plugs into an existing SaaS, with an infinite fake product instead of a block
page.**

| Project | Approach | Where it runs | Infinite fake content | Fake data / honeytokens | Fits JSON APIs | Cost model |
|---|---|---|---|---|---|---|
| **Cyber Labirinto** | Deception middleware + tarpit + escalation | In-process (Node, Edge, Python), reverse proxy, OpenResty | Yes: random procedural pages, cursors, streams, sitemaps, RSS | Yes: realistic registered creds, `.env`, secret-namespaced trap links | Yes: fake JSON API + endless pagination | Zero deps, ~µs/request, one timer |
| [Anubis](https://github.com/TecharoHQ/anubis) | Proof-of-work challenge in front of the app | Reverse proxy (single binary) | No (challenge page) | No | PoW breaks plain API clients | Client CPU for PoW; strong at stopping AI scrapers |
| [Krawl](https://github.com/BlessedRebuS/Krawl) | Cloud-native deception server / anti-crawler | Separate service | Deception content | Yes | Partially | Separate infrastructure |
| Nepenthes / LaBrea | Tarpits / honeypots at TCP level | Network | No (hold connections) | No | No | Network level, not HTTP |
| endlessh | SSH tarpit (banner drip) | Network (SSH) | No | No | No | Not web |
| PHP-HTTP-Tarpit | HTTP tarpit in PHP/Apache | PHP web server | Fake WordPress pages etc. | Some | Limited | PHP/Apache specific |
| atlas-ice | SSH tarpit, fake LLM shell, decoys, CrowdSec | Server (Linux) | Fake shell / decoys | Yes | No | Host-level |
| antlion | Express middleware sinkhole | Express only | Fake pages | Some | Limited | Node/Express only |
| Cloudflare Bot Fight / managed bots | Vendor-managed challenges | Cloudflare edge | No | No | No | Vendor lock-in |

## What Cyber Labirinto adds

1. **Infinite, non-repeating fake SaaS.** Not a static decoy template: a random
   tenant with customers, invoices, API keys, sessions, files, logs, sitemap
   chains, RSS and endless CSV/NDJSON exports — every request different, nothing
   stored. Scraped output is worthless and the bot keeps walking.
2. **Escalation instead of a wall.** Pass → monitor → tarpit → block with
   exponential backoff; shadow mode to tune on real traffic.
3. **Honeytokens that ring twice.** Hidden trap links in your *real* pages
   (secret-derived namespace, varied markup) catch stealth bots; realistic
   unmarked credentials in the fake `.env`/API are sealed with a keyed tag and
   trigger an immediate block when reused against real endpoints — even across
   instances sharing the secret.
4. **Resource discipline as a first-class feature.** One timer, token-bucket
   bandwidth, per-connection caps, bounded store, backpressure, fail-open.
5. **Platform breadth with one rules file.** Node/Express/Fastify, Fetch
   (Workers/Deno/Bun/Next.js), Python ASGI/WSGI, reverse proxy for any stack,
   OpenResty Lua, shared JSON detection and fake-data assets.

## When to choose something else

- You want a turnkey reverse proxy with a maintained challenge UI and
  Prometheus metrics for AI crawlers: **Anubis** is excellent and battle-tested.
- You want SSH/network tarpits: **endlessh**, **LaBrea**, **atlas-ice**.
- You need a full deception platform with dashboards: **Krawl** or a commercial
  deception product.
- You need enterprise WAF rules, bot scores and SLAs: a commercial vendor.

Cyber Labirinto plays well alongside them: run Anubis for challenge-able browser
traffic, keep Cyber Labirinto for the API surface and for bots that do not run
JavaScript, and feed the signed webhook events into CrowdSec/SIEM/fail2ban.

## Prior art and inspiration

- **Nepenthes** (Markus Bordihn) — fake responses to web crawlers.
- **LaBrea** — the original tarpit.
- **endlessh** — SSH tarpit; proof that slow-drip is cheap and effective.
- **Anubis** — proof-of-work as a scraper filter; popularised the debate in 2025.
- **Krawl** — deception content as a service.
- **PHP-HTTP-Tarpit**, **antlion**, **web-tarpit** — HTTP tarpit patterns.
- **atlas-ice** — decoy suites and fake shells.

The design choices here (keyed deterministic content, bandwidth-budgeted single-timer pump,
honeytoken credentials, shadow-first policy, zero-dependency multi-runtime core)
were informed by what those projects do well and where they leave room.
