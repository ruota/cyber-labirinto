import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createProxyServer } from '../src/adapters/proxy.js';

const HUMAN_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'it-IT,it;q=0.9',
  'accept-encoding': 'identity',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  cookie: 'session=abc',
};
const CURL = { 'user-agent': 'curl/8.5.0', accept: '*/*' };
const FAKE = { tarpit: { pageDelay: { min: 0, max: 0 } } };
const cleanup = [];
after(async () => { for (const fn of cleanup) { try { await fn(); } catch { /* ignore */ } } });
function makeProxy(cfg) { const p = createProxyServer(cfg); cleanup.push(() => p.close()); return p; }

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, close: () => new Promise((r) => server.close(r)) }));
  });
}

function request(port, path, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path, method, headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

const UPSTREAM_HTML = '<!doctype html><html><body><h1>UPSTREAM APP</h1></body></html>';

async function startBoth() {
  const upstream = await listen((req, res) => {
    if (req.url.startsWith('/echo')) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ url: req.url, method: req.method, xff: req.headers['x-forwarded-for'] || null, host: req.headers.host || null }));
      return;
    }
    if (req.url === '/post' && req.method === 'POST') {
      let data = '';
      req.on('data', (c) => { data += c; });
      req.on('end', () => { res.setHeader('Content-Type', 'text/plain'); res.end('got:' + data); });
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Length', Buffer.byteLength(UPSTREAM_HTML));
    res.end(UPSTREAM_HTML);
  });
  const proxy = makeProxy({ upstream: `http://127.0.0.1:${upstream.port}`, port: 0, secret: 'proxy-test', ...FAKE });
  const addr = await proxy.listen();
  return {
    upstream, proxy, port: addr.port,
    close: async () => { await proxy.close(); await upstream.close(); },
  };
}

test('reverse proxy passes humans through, forwards XFF and injects honeypot', async () => {
  const { port, upstream, close } = await startBoth();
  const r = await request(port, '/pricing', { headers: HUMAN_HEADERS });
  assert.equal(r.status, 200);
  const body = r.body.toString('utf8');
  assert.match(body, /UPSTREAM APP/);
  assert.match(body, /\/_[A-Za-z0-9]{5}\/t\/[A-Za-z0-9]{10}/);
  assert.equal(Number(r.headers['content-length']), r.body.length);

  const echo = await request(port, '/echo?x=1', { headers: HUMAN_HEADERS });
  const j = JSON.parse(echo.body.toString());
  assert.equal(j.url, '/echo?x=1');
  assert.match(j.xff, /127\.0\.0\.1/);
  await close();
});

test('reverse proxy forwards request bodies for humans', async () => {
  const { port, close } = await startBoth();
  const r = await request(port, '/post', { method: 'POST', headers: { ...HUMAN_HEADERS, 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=acme' });
  assert.equal(r.status, 200);
  assert.equal(r.body.toString(), 'got:name=acme');
  await close();
});

test('reverse proxy traps bots into the maze and blocks them', async () => {
  const { port, close } = await startBoth();
  const statuses = [];
  let fake = null;
  let blocked = null;
  for (let i = 0; i < 10; i++) {
    const r = await request(port, '/admin/users', { headers: CURL });
    statuses.push(r.status);
    const body = r.body.toString('utf8');
    if (r.status === 429) { blocked = r; break; }
    if (r.status === 200 && !body.includes('UPSTREAM APP')) fake = body;
  }
  assert.equal(statuses[0], 200);
  assert.ok(fake, 'expected fake page from the labirinto');
  assert.match(fake, /\/_[A-Za-z0-9]{5}\/t\//);
  assert.ok(blocked, `expected 429, got ${statuses}`);
  assert.ok(Number(blocked.headers['retry-after']) >= 1);
  await close();
});

function wsUpgrade(port, path, headers, waitMs = 1200) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1');
    let data = '';
    let closed = false;
    const t = setTimeout(() => { try { sock.destroy(); } catch { /* ignore */ } resolve({ data, closed, timedOut: true }); }, waitMs);
    sock.on('connect', () => {
      let raw = `GET ${path} HTTP/1.1\r\nHost: app.example\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n`;
      for (const [k, v] of Object.entries(headers)) raw += `${k}: ${v}\r\n`;
      sock.write(raw + '\r\n');
    });
    sock.on('data', (d) => {
      data += d.toString('latin1');
      if (data.includes('echo:ping')) { clearTimeout(t); sock.destroy(); resolve({ data, closed, timedOut: false }); }
    });
    sock.on('close', () => { closed = true; clearTimeout(t); resolve({ data, closed, timedOut: false }); });
    sock.on('error', () => { closed = true; clearTimeout(t); resolve({ data, closed, timedOut: false }); });
    sock.on('end', () => { closed = true; });
  });
}

test('reverse proxy forwards WebSocket upgrades for humans and drops blocked bots', async () => {
  const upstream = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('http'); });
  const upgraded = new Set();
  upstream.on('upgrade', (req, socket) => {
    upgraded.add(socket);
    socket.on('close', () => upgraded.delete(socket));
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.on('data', (d) => socket.write(Buffer.concat([Buffer.from('echo:'), d])));
    socket.on('error', () => {});
    socket.on('end', () => socket.destroy());
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  cleanup.push(() => new Promise((r) => { for (const s of upgraded) s.destroy(); upstream.close(() => r()); upstream.closeAllConnections?.(); }));
  const proxy = makeProxy({ upstream: `http://127.0.0.1:${upstream.address().port}`, port: 0, secret: 'proxy-test', ...FAKE });
  const addr = await proxy.listen();

  // human upgrade passes through and the socket pipes bidirectionally
  const sock = net.connect(addr.port, '127.0.0.1');
  const received = await new Promise((resolve) => {
    let data = '';
    let sentPing = false;
    const timer = setTimeout(() => { sock.destroy(); resolve(data); }, 2000);
    sock.on('connect', () => {
      let raw = 'GET /ws HTTP/1.1\r\nHost: app.example\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n';
      for (const [k, v] of Object.entries(HUMAN_HEADERS)) raw += `${k}: ${v}\r\n`;
      sock.write(raw + '\r\n');
    });
    sock.on('data', (d) => {
      data += d.toString('latin1');
      if (!sentPing && data.includes('101 Switching Protocols')) { sentPing = true; sock.write('ping'); }
      if (data.includes('echo:ping')) { clearTimeout(timer); sock.destroy(); resolve(data); }
    });
    sock.on('error', () => { clearTimeout(timer); resolve(data); });
  });
  assert.match(received, /101 Switching Protocols/);
  assert.match(received, /echo:ping/);

  // block the 127.0.0.1 + curl identity over plain HTTP, then try to upgrade with it
  for (let i = 0; i < 8; i++) await request(addr.port, '/admin/users', { headers: CURL });
  const blocked = await wsUpgrade(addr.port, '/ws', CURL);
  assert.ok(!blocked.data.includes('101'), `blocked upgrade must not reach upstream, got: ${blocked.data.slice(0, 80)}`);
  assert.equal(blocked.closed || blocked.timedOut, true);

  // the human identity is still allowed to upgrade
  const human2 = await wsUpgrade(addr.port, '/ws', { ...HUMAN_HEADERS });
  assert.match(human2.data, /101 Switching Protocols/, 'human upgrades keep working after a bot was blocked');
});

test('reverse proxy exposes built-in health and protected metrics endpoints', async () => {
  const upstream = await listen((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(UPSTREAM_HTML); });
  const proxy = makeProxy({ upstream: `http://127.0.0.1:${upstream.port}`, port: 0, secret: 'proxy-test', metricsToken: 's3cret', ...FAKE });
  const addr = await proxy.listen();
  const health = await request(addr.port, '/__labirinto/health', { headers: CURL });
  assert.equal(health.status, 200);
  assert.equal(JSON.parse(health.body.toString()).status, 'ok');
  const denied = await request(addr.port, '/__labirinto/metrics?token=wrong', { headers: CURL });
  assert.match(denied.body.toString(), /UPSTREAM APP/, 'wrong token falls through to the app');
  const metrics = await request(addr.port, '/__labirinto/metrics?token=s3cret', { headers: CURL });
  assert.equal(metrics.status, 200);
  assert.match(metrics.body.toString(), /cyberlabirinto_requests_total/);
  await proxy.close();
  await upstream.close();
});

test('reverse proxy streams infinite exports for tarpitted bots', async () => {
  const upstream = await listen((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(UPSTREAM_HTML); });
  const proxy = makeProxy({
    upstream: `http://127.0.0.1:${upstream.port}`, port: 0, secret: 'proxy-test',
    tarpit: { pageDelay: { min: 0, max: 0 }, bytesPerSecond: 200000, chunkSize: 128, tickMs: 10, maxBytesPerStream: 500, maxDurationMs: 5000 },
  });
  const addr = await proxy.listen();
  await request(addr.port, '/x', { headers: CURL });
  const r = await request(addr.port, '/export/invoices.csv', { headers: CURL });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/csv/);
  const body = r.body.toString('utf8');
  assert.ok(body.length <= 500 && body.length > 100);
  assert.match(body, /invoice_id,customer,amount/);
  await proxy.close();
  await upstream.close();
});
