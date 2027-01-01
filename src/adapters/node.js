// Node adapter: works as Express/Connect middleware, as a raw http handler and
// as the engine behind the Fastify adapter. Also exports helpers reused by the
// standalone reverse proxy.
import { Engine } from '../core/engine.js';
import { TarpitPool } from './tarpit.js';
import { Reporter } from '../core/reporter.js';
import { VERSION } from '../core/config.js';

const BODY_CLOSE = Buffer.from('</body>');
const EMPTY = Buffer.alloc(0);

export function clientIp(req, cfg) {
  const headers = req.headers || {};
  const tp = cfg.trustProxy;
  if (typeof tp === 'number' && tp > 0) {
    const xff = headers['x-forwarded-for'];
    if (xff) {
      const parts = String(xff).split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length) return parts[Math.max(0, parts.length - tp)] || '';
    }
  } else if (tp === true) {
    const xff = headers['x-forwarded-for'];
    if (xff) return String(xff).split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || (req.connection && req.connection.remoteAddress) || '';
}

export function toNodeInfo(req, cfg) {
  const url = req.url || '/';
  const qi = url.indexOf('?');
  const path = qi === -1 ? url : url.slice(0, qi);
  const query = qi === -1 ? '' : url.slice(qi + 1);
  const headers = req.headers || {};
  return {
    ip: clientIp(req, cfg),
    path,
    query,
    method: (req.method || 'GET').toUpperCase(),
    headers,
    ua: headers['user-agent'] || '',
  };
}

function baseHeaders(res, cfg, contentType, noStore = true) {
  res.setHeader('Content-Type', contentType);
  if (noStore) res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (cfg.serverHeader) res.setHeader('Server', cfg.serverHeader);
  if (typeof res.removeHeader === 'function') res.removeHeader('X-Powered-By');
}

export function sendStaticPage(res, page, cfg) {
  const write = () => {
    if (res.writableEnded || res.destroyed) return;
    try {
      res.statusCode = page.status || 200;
      baseHeaders(res, cfg, page.contentType);
      res.end(page.body);
    } catch {
      try { res.destroy(); } catch { /* ignore */ }
    }
  };
  if (page.delayMs > 0) {
    const t = setTimeout(write, page.delayMs);
    if (typeof t.unref === 'function') t.unref();
  } else {
    write();
  }
}

export function sendPage(res, page, cfg, pool) {
  if (!page) {
    try { res.statusCode = 500; res.end(); } catch { /* ignore */ }
    return;
  }
  if (page.stream) {
    const handle = pool.add({
      res,
      generator: page.stream,
      contentType: page.contentType,
      serverHeader: cfg.serverHeader,
    });
    if (!handle) {
      try {
        res.statusCode = 503;
        res.setHeader('Retry-After', '15');
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Service temporarily unavailable');
      } catch { /* ignore */ }
    }
    return;
  }
  sendStaticPage(res, page, cfg);
}

export function respondNode(res, decision, cfg, pool) {
  if (decision.action === 'tarpit') {
    sendPage(res, decision.page, cfg, pool);
    return;
  }
  if (decision.action === 'block') {
    if (decision.mode === 'deny' || !decision.page) {
      try {
        res.statusCode = 429;
        res.setHeader('Retry-After', String(decision.retryAfterSec || 60));
        baseHeaders(res, cfg, 'text/html; charset=utf-8');
        res.end('<!doctype html><html><head><meta charset="utf-8"><title>Too Many Requests</title></head><body><h1>429 Too Many Requests</h1><p>Please slow down and try again later.</p></body></html>');
      } catch { /* ignore */ }
      return;
    }
    sendPage(res, decision.page, cfg, pool);
  }
}

// Buffers HTML responses up to maxBytes and injects an invisible honeypot link
// before </body>, adjusting Content-Length. Handles writeHead-based senders
// (Fastify), single-shot senders (Express res.send) and chunked writes. Any
// non-HTML, compressed, streamed or oversized response is passed through
// untouched. Never throws.
export function attachHoneypotInjector(res, snippet, maxBytes = 131072) {
  if (!res || res.__clInject) return false;
  try {
    res.__clInject = true;
    const origWrite = res.write;
    const origEnd = res.end;
    const origWriteHead = res.writeHead;
    const origFlushHeaders = res.flushHeaders;
    let chunks = [];
    let size = 0;
    let released = false;
    let state = null; // null | 'buffer' | 'passthrough'
    let deferredHead = null;

    const restore = () => {
      if (released) return;
      released = true;
      res.write = origWrite;
      res.end = origEnd;
      if (origWriteHead) res.writeHead = origWriteHead;
      if (origFlushHeaders) res.flushHeaders = origFlushHeaders;
    };

    const isHtml = (ct, enc) => /text\/html/i.test(String(ct || '')) && !enc;

    const begin = () => {
      if (state) return state;
      const canInject =
        isHtml(res.getHeader('content-type'), res.getHeader('content-encoding')) &&
        !res.headersSent && res.statusCode !== 204 && res.statusCode !== 304;
      state = canInject ? 'buffer' : 'passthrough';
      return state;
    };

    const sendDeferredHead = () => {
      if (!deferredHead) return;
      const h = deferredHead;
      deferredHead = null;
      try { origWriteHead.call(res, h.statusCode, h.statusMessage); } catch { /* ignore */ }
    };

    // Flush whatever was buffered without injecting, then continue raw.
    const abandonBuffer = () => {
      sendDeferredHead();
      restore();
      for (const b of chunks) origWrite.call(res, b);
      chunks = [];
    };

    if (origWriteHead) {
      res.writeHead = function (statusCode, statusMessage, headers) {
        if (released) return origWriteHead.apply(res, arguments);
        let msg = statusMessage;
        let hdrs = headers;
        if (typeof statusMessage === 'object' && statusMessage !== null) { hdrs = statusMessage; msg = undefined; }
        let ct = res.getHeader('content-type');
        let enc = res.getHeader('content-encoding');
        if (hdrs && typeof hdrs === 'object') {
          for (const key of Object.keys(hdrs)) {
            const lk = key.toLowerCase();
            if (lk === 'content-type') ct = hdrs[key];
            if (lk === 'content-encoding') enc = hdrs[key];
          }
        }
        if (!isHtml(ct, enc) || res.headersSent) {
          state = 'passthrough';
          sendDeferredHead();
          restore();
          return origWriteHead.apply(res, arguments);
        }
        res.statusCode = statusCode;
        if (hdrs && typeof hdrs === 'object') {
          for (const key of Object.keys(hdrs)) {
            if (key.toLowerCase() === 'content-length') continue;
            try { res.setHeader(key, hdrs[key]); } catch { /* ignore */ }
          }
        }
        deferredHead = { statusCode, statusMessage: msg };
        return res;
      };
    }

    if (origFlushHeaders) {
      res.flushHeaders = function () {
        if (!released && state !== 'passthrough') {
          state = 'passthrough';
          abandonBuffer();
        }
        return origFlushHeaders.apply(res, arguments);
      };
    }

    res.write = function (chunk, encoding, cb) {
      if (released || chunk === undefined || chunk === null) return origWrite.apply(res, arguments);
      const st = begin();
      if (st !== 'buffer') {
        if (st === 'passthrough') { sendDeferredHead(); restore(); }
        return origWrite.apply(res, arguments);
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8');
      if (size + buf.length > maxBytes) {
        abandonBuffer();
        return origWrite.apply(res, arguments);
      }
      chunks.push(buf);
      size += buf.length;
      if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      return true;
    };

    res.end = function (chunk, encoding, cb) {
      if (released) return origEnd.apply(res, arguments);
      if (typeof chunk === 'function') { cb = chunk; chunk = undefined; encoding = undefined; }
      const st = begin();
      if (st !== 'buffer') {
        if (st === 'passthrough') { sendDeferredHead(); restore(); }
        return origEnd.apply(res, arguments);
      }
      let tail = null;
      if (chunk !== undefined && chunk !== null) {
        tail = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8');
      }
      if (tail && size + tail.length > maxBytes) {
        abandonBuffer();
        return origEnd.apply(res, arguments);
      }
      if (tail) { chunks.push(tail); size += tail.length; }
      let body;
      if (chunks.length === 0) body = EMPTY;
      else if (chunks.length === 1) body = chunks[0];
      else body = Buffer.concat(chunks, size);
      chunks = [];
      const inj = Buffer.from(snippet, 'utf8');
      const idx = body.indexOf(BODY_CLOSE);
      body = idx === -1 ? Buffer.concat([body, inj]) : Buffer.concat([body.subarray(0, idx), inj, body.subarray(idx)]);
      try {
        if (res.getHeader('content-length') !== undefined) res.setHeader('Content-Length', String(body.length));
        if (typeof res.removeHeader === 'function') res.removeHeader('ETag');
      } catch { /* ignore */ }
      restore();
      try {
        return origEnd.call(res, body, typeof cb === 'function' ? cb : undefined);
      } catch {
        return origEnd.call(res, body);
      }
    };
    return true;
  } catch {
    return false;
  }
}

export function createLabirinto(userConfig = {}) {
  const engine = new Engine(userConfig);
  const cfg = engine.cfg;
  let reporter = null;
  if (cfg.webhook || cfg.logFile) {
    reporter = new Reporter({ logFile: cfg.logFile, webhook: cfg.webhook });
    const prev = engine.onEvent;
    engine.onEvent = (ev) => {
      reporter.handle(ev);
      if (prev) { try { prev(ev); } catch { /* ignore */ } }
    };
  }
  const pool = new TarpitPool({ ...cfg.tarpit });

  const handler = (req, res, next) => {
    const info = toNodeInfo(req, cfg);
    let decision;
    try {
      decision = engine.inspect(info);
    } catch {
      if (typeof next === 'function') { next(); return true; }
      return false;
    }
    if (decision.action === 'pass' || decision.action === 'monitor') {
      if (decision.issueSid) {
        try { res.setHeader('Set-Cookie', `${cfg.identityCookieName}=${decision.issueSid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`); } catch { /* ignore */ }
      }
      if (decision.inject && cfg.injectHoneypots && info.method !== 'HEAD') {
        try { attachHoneypotInjector(res, engine.snippetFor(decision.botId, info.path), cfg.injectMaxBytes); } catch { /* ignore */ }
      }
      res.on('finish', () => engine.recordResponse(decision.botId, res.statusCode, info.path));
      if (typeof next === 'function') { next(); return true; }
      return false;
    }
    respondNode(res, decision, cfg, pool);
    return true;
  };

  return {
    engine,
    cfg,
    pool,
    reporter,
    version: VERSION,
    // Express/Connect middleware: never consumes the response unless tarpitting/blocking.
    middleware() {
      return (req, res, next) => { handler(req, res, next); };
    },
    // Raw http handler: returns true when the response was fully handled by the labirinto.
    handle(req, res) {
      return handler(req, res, null);
    },
    metrics: () => engine.metrics(),
    close: async () => {
      pool.stop();
      engine.close();
      if (reporter) await reporter.close();
    },
  };
}
