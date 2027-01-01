# Deployment guide

## 1. Choose a shape

| Situation | Recommended |
|---|---|
| Node / Express / Fastify app | `createLabirinto` middleware or `createFastifyLabirinto` |
| Next.js / Workers / Deno / Bun | Fetch adapter (`cyber-labirinto/adapters/fetch`) |
| Python ASGI (FastAPI, Starlette, Django) | `LabirintoASGIMiddleware` |
| Python WSGI (Flask, Django) | `LabirintoWSGIMiddleware` (mind thread-blocking streams) |
| PHP, Java, Ruby, Go, WordPress, legacy | Node reverse proxy (`cyber-labirinto proxy`) or Docker |
| OpenResty only | `integrations/nginx/cyber-labirinto.lua` (subset) |

## 2. Shadow first

```js
createLabirinto({ mode: 'monitor', onEvent: console.log });
```

Run for a day, inspect events: you will see which paths, UAs and rates are
flagged and what the labirinto *would* have done (`shadowWouldBe`). Exclude
legitimate API traffic with `allow`/`ignorePaths`, then switch to `enforce`.

## 3. Secrets and proxies

- Set `secret` from an environment variable (same value on all instances). It
  keys page content, cursors, trap links, the trap namespace and the honeytoken
  registry: changing it changes all of them (and invalidates issued credentials).
- Static assets: leave `protectPaths: null`; `.js/.css/images/fonts/...` and
  `OPTIONS` are automatically excluded from behavioural scoring. If your app
  serves API responses with static-looking extensions (e.g. `.json`), they are
  *not* in the exclusion list and stay fully scored.
- `identityCookie: true` is opt-in: a first-party `cl_sid` cookie makes the
  identity survive IP rotation for cookie-keeping clients. It is `HttpOnly;
  SameSite=Lax`, 24 h, and only set on pass/monitor responses.
- Behind one reverse proxy/CDN that appends the client IP: `trustProxy: 1`
  (takes the last `X-Forwarded-For` entry). With two proxies: `2`, etc. The
  Fetch adapter reads `CF-Connecting-IP`, `X-Real-IP`, first `X-Forwarded-For`.
- `serverHeader` is `null` by default (your stack's own `Server` header is left alone); set it only if you want to override it. The trap namespace is derived from the secret (`trapPrefix: null`); override only if you need a fixed path.

## 4. Docker

```bash
docker build -t cyber-labirinto .
docker run --rm -p 8080:8080 \
  -e UPSTREAM=http://host.docker.internal:3000 \
  cyber-labirinto
# extra CLI flags after the image name override CMD:
docker run --rm -p 8080:8080 cyber-labirinto \
  node src/cli.js proxy --host 0.0.0.0 --port 8080 \
  --upstream http://app:3000 --preset strict --trust-proxy 1 \
  --webhook https://hooks.example/labirinto --webhook-secret "$SECRET"
```

The image has no runtime dependencies; nothing is installed at runtime.

## 5. Nginx in front

Use `integrations/nginx/nginx.conf.example`:

- `proxy_buffering off` (slow-drip streams must reach the client directly);
- `proxy_read_timeout` ≥ `tarpit.maxDurationMs / 1000 + 30`;
- `limit_req` generously, and let the labirinto handle bots;
- TLS terminates at Nginx; set `trustProxy: 1`.

## 6. Kubernetes

Deploy the proxy as a sidecar or as a Deployment in front of the app:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: cyber-labirinto
spec:
  replicas: 2
  template:
    spec:
      containers:
        - name: labirinto
          image: your-registry/cyber-labirinto:0.1.0
          args: ["proxy", "--host", "0.0.0.0", "--port", "8080",
                 "--upstream", "http://app:3000", "--preset", "balanced"]
          env:
            - name: LABIRINTO_SECRET
              valueFrom: { secretKeyRef: { name: labirinto, key: secret } }
          ports: [{ containerPort: 8080 }]
          readinessProbe:
            httpGet: { path: "/__labirinto/health", port: 8080 }
          resources:
            requests: { cpu: "50m", memory: "64Mi" }
            limits: { cpu: "500m", memory: "256Mi" }
```

Notes:

- Each replica keeps its own in-memory store. With multiple replicas a client
  may hit different pods; escalation still works, just slower. Use session
  affinity if that matters.
- The proxy exposes `GET /__labirinto/health` (200 JSON) for probes and, when
  `--metrics-token` (or `metricsToken`) is set, `GET /__labirinto/metrics?token=…`
  in Prometheus text format. That namespace is reserved and never proxied.
- The proxy buffers only HTML responses for injection (≤ `injectMaxBytes`,
  128 KiB default) and only while the response is in flight.

## 7. Behind Cloudflare

- Run the labirinto on the origin (proxy) or as a Worker with the Fetch adapter.
- For Workers, set `secret` via `wrangler secret put`; the platform provides
  `CF-Connecting-IP` (already used) and terminates TLS.
- Workers have CPU-time and subrequest limits while a stream is open: the
  Fetch adapter uses `await sleep()` inside `pull()` so idle time is not CPU
  time, but keep `maxDurationMs` and `maxBytesPerStream` conservative.

## 8. Monitoring

- Prometheus: expose `metricsText(engine, { tarpit_active: pool.size })` on a
  protected route; scrape `cyberlabirinto_*` series.
- Alerts worth having: spike in `tarpit_total`, spike in `block_total`, sustained
  `tarpit_active` near `maxConcurrent`, `store_evictions_total` growth.
- Webhook: verify `x-cyber-labirinto-signature` with your secret; events are
  batched (`events[]`) and retried 3 times with backoff, then dropped.

## 9. Tuning cheatsheet

| Symptom | Action |
|---|---|
| Legit API clients get trapped | `allow` hook on API key header, or `ignorePaths` |
| Real browsers occasionally flagged | raise `thresholds.suspect`/`tarpit`, use `gentle` |
| Bots too slow to escalate | use `strict`, lower `thresholds.tarpit`, reduce velocity `free` |
| Too many open slow connections | lower `maxConcurrent`, lower `maxDurationMs`, raise `tickMs` |
| Bandwidth too high | lower `bytesPerSecond`, `maxBytesPerStream` |
| Want stealthier blocking | `blockMode: 'blackhole'` (200 OK fake check instead of 429) |
