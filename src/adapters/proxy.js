// Standalone reverse proxy: put Cyber Labirinto in front of ANY stack (PHP,
// Python, Java, Go, Rails, WordPress...) without touching application code.
// Humans and allowed traffic are streamed through untouched; bots get the maze.
import http from 'node:http';
import net from 'node:net';
import { createLabirinto, toNodeInfo, respondNode, attachHoneypotInjector } from './node.js';
import { metricsText } from '../core/reporter.js';

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

export function createProxyServer({ upstream, host = '127.0.0.1', port = 0, ...labConfig }) {
  if (!upstream) throw new Error('cyber-labirinto proxy: upstream is required (e.g. http://127.0.0.1:3000)');
  const up = new URL(upstream);
  const lab = createLabirinto(labConfig);
  const engine = lab.engine;
  const cfg = engine.cfg;

  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    // Built-in operational endpoints (reserved namespace, never proxied).
    if (url === '/__labirinto/health' || url.startsWith('/__labirinto/health?')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('{"status":"ok","version":"' + lab.version + '"}');
      return;
    }
    if (url.startsWith('/__labirinto/metrics') && cfg.metricsToken) {
      let token = null;
      try { token = new URL(url, 'http://x').searchParams.get('token'); } catch { /* ignore */ }
      if (token === cfg.metricsToken) {
        res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(metricsText(engine, { tarpit_active: lab.pool.size, tarpit_bytes_total: lab.pool.totalBytes }));
        return;
      }
    }
    const info = toNodeInfo(req, cfg);
    let decision;
    try {
      decision = engine.inspect(info);
    } catch {
      decision = { action: 'pass', inject: false };
    }
    if (decision.action === 'pass' || decision.action === 'monitor') {
      if (decision.inject && cfg.injectHoneypots && info.method !== 'HEAD') {
        try { attachHoneypotInjector(res, engine.snippetFor(decision.botId, info.path), cfg.injectMaxBytes); } catch { /* ignore */ }
      }
      res.on('finish', () => engine.recordResponse(decision.botId, res.statusCode, info.path));
      proxyPass(req, res, up, info, decision);
      return;
    }
    respondNode(res, decision, cfg, lab.pool);
  });

  server.on('upgrade', (req, socket, head) => {
    let decision;
    try { decision = engine.inspect(toNodeInfo(req, cfg)); } catch { decision = { action: 'pass' }; }
    if (decision.action !== 'pass' && decision.action !== 'monitor') {
      socket.destroy();
      return;
    }
    const upstreamSocket = net.connect(Number(up.port || 80), up.hostname, () => {
      let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      raw += '\r\n';
      upstreamSocket.write(raw);
      if (head && head.length) upstreamSocket.write(head);
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);
    });
    // Tear down both sides together: pipe() alone does not propagate destroy().
    const teardown = () => {
      try { socket.destroy(); } catch { /* ignore */ }
      try { upstreamSocket.destroy(); } catch { /* ignore */ }
    };
    // HTTP server sockets are allowHalfOpen: 'end' must also tear down, or a
    // half-closed WebSocket would keep both sockets alive forever.
    upstreamSocket.on('error', teardown);
    upstreamSocket.on('close', teardown);
    upstreamSocket.on('end', teardown);
    socket.on('error', teardown);
    socket.on('close', teardown);
    socket.on('end', teardown);
  });

  function proxyPass(req, res, target, info, decision) {
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (HOP_BY_HOP.has(k)) continue;
      headers[k] = v;
    }
    const xff = headers['x-forwarded-for'];
    headers['x-forwarded-for'] = xff ? `${xff}, ${info.ip}` : info.ip;
    headers['x-forwarded-proto'] = headers['x-forwarded-proto'] || 'http';
    headers['x-forwarded-host'] = headers['x-forwarded-host'] || headers.host || '';

    const upReq = http.request({
      hostname: target.hostname,
      port: Number(target.port || 80),
      path: req.url,
      method: req.method,
      headers,
    }, (upRes) => {
      res.statusCode = upRes.statusCode || 502;
      for (const [k, v] of Object.entries(upRes.headers)) {
        if (HOP_BY_HOP.has(k)) continue;
        try { res.setHeader(k, v); } catch { /* ignore */ }
      }
      if (decision && decision.issueSid) {
        try {
          const cookie = `${cfg.identityCookieName}=${decision.issueSid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`;
          const prev = res.getHeader('set-cookie');
          res.setHeader('Set-Cookie', prev ? [].concat(prev, cookie) : cookie);
        } catch { /* ignore */ }
      }
      upRes.on('error', () => { try { res.destroy(); } catch { /* ignore */ } });
      upRes.pipe(res);
    });
    upReq.on('error', () => {
      if (!res.headersSent) {
        try {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('Bad Gateway');
        } catch { /* ignore */ }
      } else {
        try { res.destroy(); } catch { /* ignore */ }
      }
    });
    req.on('error', () => upReq.destroy());
    req.pipe(upReq);
  }

  return {
    lab,
    engine,
    server,
    listen() {
      return new Promise((resolve) => {
        server.listen(port, host, () => resolve(server.address()));
      });
    },
    close() {
      return new Promise((resolve) => {
        lab.close().finally(() => {
          server.close(() => resolve());
          if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        });
      });
    },
  };
}
