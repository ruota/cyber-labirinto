# Contributing to Cyber Labirinto

Thanks for helping! This project values small, sharp, well-tested changes.

## Development setup

Requirements: Node.js 18+ (CI tests 18/20/22/24), Python 3.9+ for the Python
adapter, git. No runtime dependencies.

```bash
git clone https://github.com/cyber-labirinto/cyber-labirinto.git
cd cyber-labirinto
npm install                 # devDependencies only (express, fastify for tests)
npm test                    # 92 tests (node:test; Express/Fastify/Bun/Deno parts skip if missing)
npm run lint                # JS/TS/JSON/SH/PY syntax + rules sync
npm run test:coverage       # coverage of src/ (CI gate: 90/75/85)
npm run check:integrations  # nginx -t, luajit, TypeScript examples (if installed)
npm run bench               # micro-benchmarks
npm run demo                # demo SaaS on :8099

pip install pytest fastapi starlette flask django lupa
PYTHONPATH=python pytest python/tests -q   # 30 tests incl. real frameworks + Lua script
```

CI runs all of the above across Node 18/20/22/24, Python 3.9/3.12, Bun, Deno,
Nginx/Lua and a real Docker build + container smoke. See the "Testing" section
of the README for the exact matrix and for what is *not* covered end-to-end.

## Project layout

- `src/core/` — portable engine, detector, policy, store, labyrinth, reporter.
  **Do not import `node:*` modules here** — it runs on Workers/Deno/Bun too.
- `src/adapters/` — Node, Fetch, Fastify, reverse proxy, tarpit pool.
- `rules/` — `detection.json` (weights, regexes, presets, honeytoken config) and
  `fake_data.json` (word lists). These are the single source of truth for JS and
  Python. After editing, run `node scripts/build-rules.mjs` and commit the
  regenerated files (`src/core/rules.generated.js`,
  `src/core/labyrinth/fake_data.generated.js`, `python/cyberlabirinto/*.json`).
- `python/` — stdlib-only ASGI/WSGI adapter and tests.
- `integrations/` — Nginx/OpenResty examples.
- `examples/` — runnable snippets per platform.
- `docs/` — architecture, threat model, deployment, comparison.

## Design rules

1. **Zero runtime dependencies.** Ask before adding one; tests may use
   devDependencies.
2. **Low CPU, bounded resources.** New code must be O(1) or bounded per request,
   must not add per-connection timers when a shared one works, and must respect
   backpressure.
3. **Keyed PRNG for anything client-visible.** Page data, cursors, sitemap/RSS
   tokens, trap links, brands and credentials derive from the deployment secret
   via `token()` / `makeGen(secret|botId|path|cursor)`: unpredictable from
   outside, stable on refetch and coherent across pagination. Sealed credentials
   carry an 8-char keyed tag (`keyedTag`/`verifyTag`) so reuse is verifiable
   across instances without shared state; streams must not register secrets.
   Never expose the secret or botId in output, never use a public/counter seed.
   Fresh entropy (`randomId`/`randomSeed`) is only for secrets, cookies and
   timing jitter. Human-safety: static subresources and `OPTIONS` must not feed
   velocity/timing/404 signals.
4. **Fake data only.** Emails use fictional/consumer domains from
   `rules/fake_data.json` (no email is ever sent); IPs use RFC 5737 ranges
   (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`); no real people or valid
   credentials. Issued credentials must never carry a marker: register them with
   `onSecret` / `registerSecret` instead.
5. **Fail-open.** Errors in detection, injection or reporting must never break
   the real response path.
6. **Rules stay in JSON** so the JS and Python cores share them. Add tests for
   new signals in both where applicable.
7. **No comments in code unless they explain *why*.** Follow the existing style
   (ESM, no semicolon-less tricks, explicit names).

## Adding a signal or a fake page

- Signal: add a regex+weight to `rules/detection.json` (`uaPatterns` or
  `pathPatterns`) or a computed rule in `src/core/detector.js` and the matching
  Python code, plus tests in `test/detector.test.js` and
  `python/tests/test_labirinto.py`.
- Fake page: add a renderer in `src/core/labyrinth/pages.js`, route it in
  `src/core/labyrinth/index.js`, add a Python twin in
  `python/cyberlabirinto/labyrinth.py` if it fits the Python subset, and extend
  the route table test in `test/labyrinth.test.js`.

## Tests and verification

Before opening a PR:

```bash
npm test && npm run lint && npm run test:coverage
PYTHONPATH=python pytest python/tests -q
```

CI runs both on multiple versions. Please add tests for every behaviour change,
including negative cases (humans must never be trapped; injection must not
corrupt gzip/chunked/oversized responses).

## Commit and PR style

- Small, focused commits with imperative messages ("add fake GraphQL endpoint",
  "fix injector with writeHead", "detector: lower velocity threshold").
- One feature/fix per PR. Describe the problem, the approach, and how you
  tested it. Link related issues.
- Update `CHANGELOG.md` under "Unreleased" for user-visible changes.
- By contributing you agree that your contributions are licensed under MIT.

## Reporting bugs / ideas

Use the issue templates. For security issues, follow [SECURITY.md](SECURITY.md)
instead of opening a public issue.

## Code of conduct

See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Be decent to each other.
