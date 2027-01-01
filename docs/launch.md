# Launch checklist — ruota/cyber-labirinto

Everything that can be prepared locally is done. The steps below need your
GitHub account / npm / PyPI credentials.

## 1. Push (one command)

The remote `origin` is already configured as
`git@github.com:ruota/cyber-labirinto.git`, branch `main`, and the annotated tag
`v0.1.0` is ready locally.

```bash
git push -u origin main --follow-tags
```

`--follow-tags` pushes `v0.1.0` together with `main`.
(If you prefer: `git push -u origin main && git push origin v0.1.0`.)

After the push, check that the **CI** badge turns green:
https://github.com/ruota/cyber-labirinto/actions

## 2. Repository settings (web UI)

- **Description**: `Infinite fake-SaaS labyrinth & low-CPU tarpit for malicious bots. Zero deps. Node, Express, Fastify, Workers, Deno, Bun, Next.js, Python, Nginx, reverse proxy.`
- **Website**: leave empty or point to a live demo if you host one.
- **Topics**: `anti-bot`, `tarpit`, `honeypot`, `bot-mitigation`, `scraper`, `security`, `deception`, `express`, `fastify`, `cloudflare-workers`, `nextjs`, `nginx`, `openresty`, `fastapi`, `django`, `flask`, `zero-dependencies`
- **Social preview**: upload `assets/social-card.png` (1200×630).
- Enable **Discussions**, **Private vulnerability reporting** (Security tab),
  and **Dependabot alerts**.
- Pin the repository on your profile.

## 3. GitHub Release `v0.1.0`

Title: `Cyber Labirinto 0.1.0`

Body (copy/paste):

```markdown
**Don't block the bots. Waste their time.**

Cyber Labirinto is a defensive deception layer for SaaS: suspicious agents are
not told "403" — they are dropped into an infinite, coherent fake SaaS (fake
customers, invoices, API keys, endless exports and sitemaps) while the real
application keeps running at full speed.

### Highlights
- Zero runtime dependencies. Node 18+, ESM, edge-safe Fetch adapter.
- 8+ platforms: Node/Express, Fastify, Cloudflare Workers / Deno / Bun / Next.js
  (Fetch API), Python ASGI/WSGI, standalone reverse proxy for any stack,
  Nginx/OpenResty example.
- Keyed deterministic maze: unpredictable from outside, stable on refetch,
  coherent pagination, monotonic login/poll/job state.
- Honeytokens without markers: realistic credentials sealed with a keyed tag,
  verifiable across instances sharing the secret; invisible trap links under a
  secret-derived namespace.
- One-timer tarpit with a global byte budget, fair round-robin, backpressure
  and bounded memory.
- Human-safe scoring: static assets and OPTIONS preflights never count as bot
  behaviour; declared good bots allowed; shadow mode (`mode: 'monitor'`).
- 122 tests (92 Node + 30 Python), 95.8% line coverage on `src/`, real
  Express 5 / Fastify 5 / Bun / Deno / FastAPI / Starlette / Flask / Django tests,
  `nginx -t` + Lua functional tests, Docker smoke in CI.

### Try it
```bash
npm run demo          # fake SaaS on :8099, browser works, curl gets the maze
npm test
npm run test:python   # needs: pip install pytest fastapi starlette flask django lupa
```

### Honest limits
Deception, not magic: a bot with a real browser, residential IPs and human
pacing can stay under thresholds. Start in monitor mode, never trap humans,
keep the resource caps on. Threat model: `docs/threat-model.md`.

MIT. PRs and issues welcome.
```

## 4. Publish packages (optional but recommended before posting)

Names were available at the time of writing (`cyber-labirinto` on npm,
`cyberlabirinto` on PyPI).

```bash
# npm
npm login
npm publish

# PyPI
python -m pip install --upgrade build twine
python -m build python/
twine upload python/dist/*
```

## 5. Optional: live demo

Any small host (Fly.io / Render / Railway) can run:

```bash
node src/cli.js demo --port 8080 --strict
```

Add the URL as repo Website and in the post ("live demo"). Keep it rate-limited
and label it as a fake SaaS demo.

## 6. Suggested "good first issue" labels

- Add a Go adapter for the same rules
- Shared (Redis) store adapter for multi-instance deployments
- OpenResty Lua: derive `trap_prefix` from a configured secret
- Next.js example: E2E test in CI
- Cloudflare Workers: run the example inside `workerd` in CI

## 7. Post drafts (update numbers only if tests change)

### X (thread)

1. Blocking bots teaches them to rotate IP. So I built a maze instead: suspicious agents get a fake SaaS — fake customers, invoices, API keys, endless exports — while the real app runs untouched. Zero runtime deps, 122 tests, 8+ platforms. 🧵
2. How it works: score → monitor → tarpit → block. Pages are keyed-random (stable on refetch, coherent pagination), credentials look real and are sealed across instances, the tarpit uses 1 timer + a global byte budget.
3. Works with Express, Fastify, Workers/Deno/Bun/Next.js, Python ASGI/WSGI, Nginx/OpenResty — or as a reverse proxy in front of any stack. `npm run demo` to see it.
4. Honest limits: a real-browser bot with residential IPs can stay under thresholds; static assets never count as bot behaviour; start in monitor mode; never trap humans. Threat model is in the repo. → github.com/ruota/cyber-labirinto

### LinkedIn

Il traffico automatizzato è ormai una quota enorme del web. Bloccare un bot lo fa solo riprovare con un altro IP. Ho costruito Cyber Labirinto: chi supera le soglie non riceve un 403, ma un finto back-office SaaS infinito e coerente — clienti, fatture, chiavi API, export che non finiscono — con CPU e banda limitate, honeytoken senza marker e un namespace trappola derivato dal secret. Zero dipendenze, 122 test, 8+ piattaforme (Node, Express, Fastify, Workers, Deno, Bun, Next.js, Python, Nginx, reverse proxy). Non è magia: il threat model è nel repo, gli umani non vengono intrappolati e si parte in modalità monitor. Feedback benvenuto. → github.com/ruota/cyber-labirinto
