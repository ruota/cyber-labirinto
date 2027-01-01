# Security Policy

Cyber Labirinto is defensive security software. We take reports about the
project itself seriously — including ways to bypass the detection, escape the
labyrinth's resource bounds, make the honeypot injector corrupt responses, or
cause the tarpit to amplify traffic.

## Supported versions

| Version | Supported |
|---|---|
| 0.1.x | yes |

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

- Open a private report via GitHub Security Advisories ("Report a vulnerability")
  on the repository, or contact the maintainers listed there.
- Include: affected component (JS core, Node/Fetch/Fastify/proxy adapter, Python
  adapter, Nginx Lua, rules), a minimal reproduction, impact, and any suggested fix.
- We aim to acknowledge within 72 hours and to ship a fix or mitigation within
  30 days for confirmed issues. We will credit reporters unless you prefer not.

## Scope

In scope:

- Bypasses that let a clearly automated client avoid escalation in the default
  configuration (`balanced`) without using an allowlisted identity or a real
  browser.
- Resource exhaustion of the labirinto itself (store, tarpit pool, injector,
  regex, webhook queue) beyond configured bounds.
- Response corruption caused by honeypot injection (Content-Length, encoding,
  chunking, HEAD, status codes).
- Reflected/stored injection into the fake pages (XSS in the maze, header
  injection, unbounded path reflection).
- Signature verification issues in webhook events.
- Denial of service caused by the tarpit (amplification, slowloris-like effects
  on the host).

Out of scope:

- The fact that a sophisticated bot with a real browser and residential IPs can
  stay below heuristic thresholds (documented limitation, see
  [docs/threat-model.md](docs/threat-model.md)).
- Fake data being fake (it is the point). Emails use fictional/consumer domains
  from `rules/fake_data.json` and IPs use RFC 5737 ranges on purpose; no email is
  ever sent.
- Missing features or tuning advice — use issues/Discussions for those.
- Vulnerabilities in third-party devDependencies used only for tests
  (`express`, `fastify`).

## Hardening checklist for operators

- Set a strong, stable `secret` via environment variable (keys page content, cursors, trap namespace, honeytoken registry).
- Configure `trustProxy` to match your actual proxy chain — do not trust
  client-supplied `X-Forwarded-For` when not behind a proxy.
- Start in `mode: 'monitor'`, review events, then `enforce`.
- Keep resource limits (`tarpit.maxConcurrent`, `bytesPerSecond`,
  `maxDurationMs`, `maxBytesPerStream`, `maxEntries`) at sane values.
- Keep `metricsToken` set if you expose the proxy metrics endpoint.
- Verify webhook signatures with your `webhook.secret`.
- Never issue real credentials that look like the maze's sealed secrets (8-char keyed tag at the end); the legacy `clh_` prefix remains reserved and flagged.
- Do not expose the store or raw events to untrusted parties; they contain
  client UA snippets and hashed identities (and raw IPs only if `includeIp`).
