// Web Fetch adapter: Cloudflare Workers, Deno, Bun, Next.js middleware, Vercel
// Edge, Netlify Edge. No Node APIs. Tarpit streams are paced with await sleep()
// inside pull(), so idle time costs no CPU and backpressure is respected.
import { Engine } from '../core/engine.js';
import { VERSION } from '../core/config.js';

const encoder = new TextEncoder();

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal && signal.aborted) return resolve();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    const t = setTimeout(finish, ms);
    if (signal && signal.addEventListener) {
      signal.addEventListener('abort', () => { clearTimeout(t); finish(); }, { once: true });
    }
  });
}

function securityHeaders(extra = {}) {
  return {
    'cache-control': 'no-store, no-cache, must-revalidate, private',
    'x-robots-tag': 'noindex, nofollow, noarchive, nosnippet',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...extra,
  };
}

function clientIp(headers, cfg) {
  return (
    headers['cf-connecting-ip'] ||
    headers['x-real-ip'] ||
    headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    headers['true-client-ip'] ||
    ''
  );
}

export function createFetchLabirinto(userConfig = {}) {
  const engine = new Engine(userConfig);
  const cfg = engine.cfg;

  function toInfo(request) {
    const url = new URL(request.url);
    const headers = {};
    request.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
    return {
      ip: clientIp(headers, cfg),
      path: url.pathname,
      query: url.search.startsWith('?') ? url.search.slice(1) : url.search,
      method: String(request.method || 'GET').toUpperCase(),
      headers,
      ua: headers['user-agent'] || '',
    };
  }

  function inspect(request) {
    let info;
    try { info = toInfo(request); } catch { info = { ip: '', path: '/', query: '', method: 'GET', headers: {}, ua: '' }; }
    const decision = engine.inspect(info);
    decision.info = info;
    return decision;
  }

  function pageResponse(page, request) {
    const headers = securityHeaders({ 'content-type': page.contentType });
    if (page.stream) {
      const generator = page.stream;
      const maxBytes = Math.min(cfg.tarpit.maxBytesPerStream, 2000000);
      const maxDuration = cfg.tarpit.maxDurationMs;
      const chunkBytes = Math.min(cfg.tarpit.chunkSize, 1024);
      const interval = Math.max(50, Math.round((chunkBytes / Math.max(1, cfg.tarpit.bytesPerSecond)) * 1000 * Math.min(4, Math.max(1, cfg.tarpit.maxConcurrent > 10 ? 1 : cfg.tarpit.maxConcurrent))));
      const signal = request && request.signal;
      let sent = 0;
      let closed = false;
      let timer = null;
      const start = Date.now();
      const stream = new ReadableStream({
        async pull(controller) {
          if (closed) return;
          if (signal && signal.aborted) { closed = true; try { controller.close(); } catch { /* ignore */ } return; }
          if (sent >= maxBytes || Date.now() - start >= maxDuration) { closed = true; try { controller.close(); } catch { /* ignore */ } return; }
          const jitter = cfg.tarpit.pacingJitter || 0;
          await sleep(interval * (1 - jitter + Math.random() * 2 * jitter), signal);
          if (closed || (signal && signal.aborted)) return;
          let next;
          try { next = generator.next(); } catch { next = { done: true }; }
          if (next.done || next.value == null) { closed = true; try { controller.close(); } catch { /* ignore */ } return; }
          let chunk = String(next.value);
          const maxChunk = Math.min(chunkBytes, maxBytes - sent);
          if (chunk.length > maxChunk) chunk = chunk.slice(0, maxChunk);
          sent += chunk.length;
          try { controller.enqueue(encoder.encode(chunk)); } catch { closed = true; }
          if (sent >= maxBytes) { closed = true; try { controller.close(); } catch { /* ignore */ } }
        },
        cancel() {
          closed = true;
          if (timer) clearTimeout(timer);
          try { generator.return?.(); } catch { /* ignore */ }
        },
      });
      return new Response(stream, { status: page.status || 200, headers });
    }
    return sleep(page.delayMs || 0, request && request.signal).then(() => {
      return new Response(page.body, { status: page.status || 200, headers });
    });
  }

  async function respond(decision, request) {
    if (decision.action === 'block' && (decision.mode === 'deny' || !decision.page)) {
      return new Response(
        '<!doctype html><html><head><meta charset="utf-8"><title>Too Many Requests</title></head><body><h1>429 Too Many Requests</h1><p>Please slow down and try again later.</p></body></html>',
        {
          status: 429,
          headers: securityHeaders({
            'content-type': 'text/html; charset=utf-8',
            'retry-after': String(decision.retryAfterSec || 60),
          }),
        }
      );
    }
    if (decision.page) return pageResponse(decision.page, request);
    return new Response('Forbidden', { status: 403, headers: securityHeaders({ 'content-type': 'text/plain' }) });
  }

  // Inject the honeypot into HTML responses when enabled and small enough.
  async function wrap(response, decision) {
    if (!decision || !response) return response;
    if (decision.action === 'pass' || decision.action === 'monitor') {
      try { engine.recordResponse(decision.botId, response.status, decision.info ? decision.info.path : ''); } catch { /* ignore */ }
    }
    if (!response.ok) return response;
    const cookie = decision.issueSid
      ? `${cfg.identityCookieName}=${decision.issueSid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
      : null;
    const wantInject = decision.inject && cfg.injectHoneypots;
    if (!cookie && !wantInject) return response;
    const headersWithCookie = () => {
      const h = new Headers(response.headers);
      if (cookie) h.append('set-cookie', cookie);
      return h;
    };
    try {
      const ct = response.headers.get('content-type') || '';
      const enc = response.headers.get('content-encoding');
      const len = response.headers.get('content-length');
      const injectable = wantInject && /text\/html/i.test(ct) && !enc && !(len && Number(len) > cfg.injectMaxBytes);
      if (!injectable) {
        if (!cookie) return response;
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers: headersWithCookie() });
      }
      const text = await response.text();
      if (text.length > cfg.injectMaxBytes) {
        const headers = cookie ? headersWithCookie() : response.headers;
        return new Response(text, { status: response.status, statusText: response.statusText, headers });
      }
      const snippet = engine.snippetFor(decision.botId, decision.info ? decision.info.path : '');
      const idx = text.toLowerCase().lastIndexOf('</body>');
      const body = idx === -1 ? text + snippet : text.slice(0, idx) + snippet + text.slice(idx);
      const headers = headersWithCookie();
      headers.delete('content-length');
      headers.delete('etag');
      headers.set('content-length', String(encoder.encode(body).length));
      return new Response(body, { status: response.status, statusText: response.statusText, headers });
    } catch {
      return response;
    }
  }

  // Convenience: inspect + (tarpit/block OR call handler + inject).
  async function fetch(request, handler) {
    const decision = inspect(request);
    if (decision.action === 'pass' || decision.action === 'monitor') {
      if (typeof handler !== 'function') return null;
      const res = await handler(request);
      return wrap(res, decision);
    }
    return respond(decision, request);
  }

  return {
    engine,
    cfg,
    version: VERSION,
    inspect,
    respond,
    wrap,
    fetch,
    metrics: () => engine.metrics(),
    close: () => engine.close(),
  };
}
