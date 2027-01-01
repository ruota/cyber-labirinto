## What and why

<!-- Describe the problem and the approach. Link issues. -->

## How it was tested

```bash
npm test
npm run lint
PYTHONPATH=python pytest python/tests -q
```

## Checklist

- [ ] New/changed behaviour is covered by tests (including human-never-trapped cases)
- [ ] No runtime dependencies added (devDependencies allowed for tests)
- [ ] Client-visible data is random (no predictable seed/counter)
- [ ] Fake data stays in `.example` domains / RFC 5737 IPs / fake credentials
- [ ] Rules changed? `node scripts/build-rules.mjs` ran and generated files are committed
- [ ] Core files (`src/core/`, `adapters/fetch.js`) still have no `node:` imports
- [ ] `CHANGELOG.md` updated under Unreleased (if user-visible)
- [ ] Docs updated if configuration/behaviour changed
