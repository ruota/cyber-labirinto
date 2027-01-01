import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { createLabirinto } from '../src/adapters/node.js';
import { metricsText } from '../src/core/reporter.js';

const HUMAN_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'it-IT,it;q=0.9,en;q=0.8',
  'accept-encoding': 'gzip, deflate, br',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  cookie: 'session=abc123',
};
const CURL = { 'user-agent': 'curl/8.5.0', accept: '*/*' };
const FAST = { tarpit: { pageDelay: { min: 0, max: 0 } } };
const cleanup = [];
after(async () => { for (const fn of cleanup) { try { await fn(); } catch { /* ignore */ } } });
function makeLab(cfg) { const lab = createLabirinto(cfg); cleanup.push(() => lab.close()); return lab; }

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    cleanup.push(() => new Promise((r) => { server.close(() => r()); if (server.closeAllConnections) server.closeAllConnections(); }));
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, close: () => new Promise((r) => { server.close(() => r()); if (server.closeAllConnections) server.closeAllConnections(); }) });
    });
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

const REAL_HTML = '<!doctype html><html><head><title>Real</title></head><body><h1>REAL APP</h1></body></html>';

function makeApp(lab, real = REAL_HTML) {
  return (req, res) => {
    if (lab.handle(req, res)) return;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('ETag', '"abc"');
    res.setHeader('Content-Length', Buffer.byteLength(real));
    res.end(real);
  };
}

test('humans pass through and get the real page with an invisible honeypot injected', async () => {
  const lab = makeLab({ secret: 'node-test', ...FAST });
  const srv = await listen(makeApp(lab));
  const r = await request(srv.port, '/pricing', { headers: HUMAN_HEADERS });
  assert.equal(r.status, 200);
  const body = r.body.toString('utf8');
  assert.match(body, /REAL APP/);
  assert.match(body, /\/_[A-Za-z0-9]{5}\/t\/[A-Za-z0-9]{10}/);
  assert.match(body, /aria-hidden="true" tabindex="-1"/);
  assert.ok(body.indexOf(lab.cfg.trapPrefix + 't/') < body.indexOf('</body>'), 'honeypot must be before </body>');
  assert.equal(Number(r.headers['content-length']), r.body.length, 'content-length must be corrected');
  assert.equal(r.headers.etag, undefined, 'etag must be dropped after modifying the body');
  await lab.close();
  await srv.close();
});

test('gzip-encoded, oversized and non-html responses are passed through untouched', async () => {
  const gz = zlib.gzipSync(Buffer.from(REAL_HTML));
  const lab = makeLab({ secret: 'node-test', injectMaxBytes: 300, ...FAST });
  const srv = await listen((req, res) => {
    if (lab.handle(req, res)) return;
    if (req.url === '/gzip') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', gz.length);
      res.end(gz);
      return;
    }
    if (req.url === '/json') {
      res.setHeader('Content-Type', 'application/json');
      res.end('{"hello":"world"}');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(REAL_HTML + '<!-- ' + 'x'.repeat(600) + ' -->');
  });
  const g = await request(srv.port, '/gzip', { headers: HUMAN_HEADERS });
  assert.equal(g.status, 200);
  assert.deepEqual(g.body, gz);
  assert.equal(g.headers['content-encoding'], 'gzip');

  const j = await request(srv.port, '/json', { headers: HUMAN_HEADERS });
  assert.equal(j.body.toString(), '{"hello":"world"}');
  assert.equal(j.headers['content-type'], 'application/json');

  const big = await request(srv.port, '/big', { headers: HUMAN_HEADERS });
  const bigBody = big.body.toString('utf8');
  assert.ok(bigBody.length > 600);
  assert.ok(!bigBody.includes(lab.cfg.trapPrefix + 't/'), 'oversized html must not be modified');
  await lab.close();
  await srv.close();
});

test('a curl bot gets real content once, then fake maze pages, then 429 with Retry-After', async () => {
  const lab = makeLab({ secret: 'node-test', ...FAST });
  const srv = await listen(makeApp(lab));
  const statuses = [];
  const bodies = [];
  let retryAfter = null;
  for (let i = 0; i < 10; i++) {
    const r = await request(srv.port, '/admin/users', { headers: CURL });
    statuses.push(r.status);
    bodies.push(r.body.toString('utf8'));
    if (r.status === 429) { retryAfter = r.headers['retry-after']; break; }
  }
  assert.equal(statuses[0], 200);
  assert.match(bodies[0], /REAL APP/, 'first curl request is only monitored');
  const fakeIndex = bodies.findIndex((b) => !b.includes('REAL APP') && b.includes('<!doctype html>'));
  assert.ok(fakeIndex > 0, 'expected fake maze page');
  assert.match(bodies[fakeIndex], /\/_[A-Za-z0-9]{5}\/t\//);
  assert.ok(statuses.includes(429), `expected 429 in ${statuses}`);
  assert.ok(Number(retryAfter) >= 1);
  const finalBody = bodies[bodies.length - 1];
  assert.match(finalBody, /Too Many Requests/);
  const m = lab.metrics();
  assert.ok(m.tarpit >= 1);
  assert.ok(m.block >= 1);
  assert.ok(m.requests >= 4);
  await lab.close();
  await srv.close();
});

test('trap link and honeytoken credentials are handled by the adapter', async () => {
  const lab = makeLab({ secret: 'node-test', ...FAST });
  const srv = await listen(makeApp(lab));
  const trap = await request(srv.port, lab.cfg.trapPrefix + 't/abcdef123456', { headers: HUMAN_HEADERS });
  assert.equal(trap.status, 200);
  assert.match(trap.body.toString(), /Checking your browser/);
  assert.equal(trap.headers['x-robots-tag'].includes('noindex'), true);

  const cred = await request(srv.port, '/api/me', { headers: { ...HUMAN_HEADERS, authorization: 'Bearer clh_live_abcdefghijklmnop' } });
  assert.equal(cred.status, 429);
  await lab.close();
  await srv.close();
});

test('stream endpoints are paced, capped and end cleanly', async () => {
  const lab = makeLab({
    secret: 'node-test',
    tarpit: { pageDelay: { min: 0, max: 0 }, bytesPerSecond: 200000, chunkSize: 128, tickMs: 10, maxBytesPerStream: 600, maxDurationMs: 5000 },
  });
  const srv = await listen(makeApp(lab));
  await request(srv.port, '/x', { headers: CURL }); // monitor (passes to real app)
  const r = await request(srv.port, '/export/users.csv', { headers: CURL });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/csv/);
  const body = r.body.toString('utf8');
  assert.ok(body.length >= 200 && body.length <= 600, `unexpected stream length ${body.length}`);
  assert.match(body, /^id,email,name,plan,status,mrr,created_at,card_last4,api_key\n/);
  assert.match(body, /ak_(live|test)_[A-Za-z0-9]{28}/);
  await lab.close();
  await srv.close();
});

test('blockMode blackhole answers blocked bots with the endless fake check page', async () => {
  const lab = makeLab({ secret: 'node-test', blockMode: 'blackhole', ...FAST });
  const srv = await listen(makeApp(lab));
  let last;
  for (let i = 0; i < 8; i++) last = await request(srv.port, '/api/data', { headers: CURL });
  assert.equal(last.status, 200, 'never reveal the block');
  assert.match(last.body.toString(), /Checking your browser/);
  assert.match(last.body.toString(), /\/_[A-Za-z0-9]{5}\/poll/);
  await lab.close();
  await srv.close();
});

test('blockMode tarpit serves fake pages for blocked bots and never reveals 429', async () => {
  const lab = makeLab({ secret: 'node-test', blockMode: 'tarpit', ...FAST });
  const srv = await listen(makeApp(lab));
  let last;
  for (let i = 0; i < 8; i++) last = await request(srv.port, '/admin/users', { headers: CURL });
  assert.equal(last.status, 200, 'block is silent: still 200');
  assert.match(last.body.toString(), /Customers/);
  assert.match(last.body.toString(), /\/_[A-Za-z0-9]{5}\/t\//);
  assert.ok(lab.metrics().block >= 1);
  await lab.close();
  await srv.close();
});

test('many concurrent tarpit streams stay bounded by the global budget', async () => {
  const lab = makeLab({
    secret: 'node-test',
    thresholds: { block: 1e9 },
    tarpit: { pageDelay: { min: 0, max: 0 }, bytesPerSecond: 400000, chunkSize: 128, tickMs: 10, maxConcurrent: 100, maxDurationMs: 5000, maxBytesPerStream: 400 },
  });
  const srv = await listen(makeApp(lab));
  await request(srv.port, '/warmup', { headers: CURL }); // monitor (passes to real app)
  const results = await Promise.all(Array.from({ length: 40 }, () => request(srv.port, '/export/users.csv', { headers: CURL })));
  for (const r of results) {
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /text\/csv/);
    assert.ok(r.body.length > 50 && r.body.length <= 400, `unexpected length ${r.body.length}`);
    assert.match(r.body.toString(), /^id,email,name/);
    assert.match(r.body.toString(), /ak_(live|test)_[A-Za-z0-9]{28}/);
  }
  assert.equal(lab.pool.size, 0, 'all streams must be cleaned up');
  assert.ok(lab.pool.totalFinished >= 40);
  assert.equal(lab.pool.rejected, 0);
  await lab.close();
  await srv.close();
});

test('middleware() is Connect/Express compatible and calls next() for humans', async () => {
  const lab = makeLab({ secret: 'node-test', ...FAST });
  const mw = lab.middleware();
  const srv = await listen((req, res) => {
    mw(req, res, () => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(REAL_HTML);
    });
  });
  const human = await request(srv.port, '/', { headers: HUMAN_HEADERS });
  assert.equal(human.status, 200);
  assert.match(human.body.toString(), /REAL APP/);
  assert.match(human.body.toString(), /\/_[A-Za-z0-9]{5}\/t\//);

  const bot1 = await request(srv.port, '/admin/users', { headers: CURL });
  assert.equal(bot1.status, 200);
  const bot2 = await request(srv.port, '/admin/users', { headers: CURL });
  assert.match(bot2.body.toString(), /\/_[A-Za-z0-9]{5}\/t\//);
  assert.ok(!bot2.body.toString().includes('REAL APP'));
  await lab.close();
  await srv.close();
});

test('identityCookie (opt-in) keeps the identity across IP rotation; off by default', async () => {
  const labOff = makeLab({ secret: 'node-test', trustProxy: 1, ...FAST });
  const srvOff = await listen(makeApp(labOff));
  const r0 = await request(srvOff.port, '/', { headers: { ...HUMAN_HEADERS, 'x-forwarded-for': '203.0.113.1' } });
  assert.equal(r0.headers['set-cookie'], undefined, 'no cookie unless identityCookie is enabled');

  const lab = makeLab({ secret: 'node-test', trustProxy: 1, identityCookie: true, thresholds: { block: 1e9 }, ...FAST });
  const srv = await listen(makeApp(lab));
  const first = await request(srv.port, '/api/data', { headers: { ...CURL, 'x-forwarded-for': '198.51.100.50' } });
  const raw = first.headers['set-cookie'];
  assert.ok(raw && raw.length >= 1, 'expected a Set-Cookie');
  const cookie = raw[0].split(';')[0];
  assert.match(cookie, /^cl_sid=[A-Za-z0-9]{24}$/);
  for (let i = 0; i < 4; i++) await request(srv.port, '/admin/users', { headers: { ...CURL, cookie, 'x-forwarded-for': '198.51.100.50' } });
  const rotated = await request(srv.port, '/admin/users', { headers: { ...CURL, cookie, 'x-forwarded-for': '203.0.113.99' } });
  assert.ok(!rotated.body.toString().includes('REAL APP'), 'same cookie from a new IP stays trapped');
  assert.match(rotated.body.toString(), /Customers/);
  await labOff.close();
  await lab.close();
  await srvOff.close();
  await srv.close();
});

test('tarpit responses do not force a Server header by default; serverHeader is opt-in', async () => {
  const lab = makeLab({ secret: 'node-test', ...FAST });
  const srv = await listen(makeApp(lab));
  let r;
  for (let i = 0; i < 8; i++) r = await request(srv.port, '/admin/users', { headers: CURL });
  assert.equal(r.status, 429);
  assert.equal(r.headers.server, undefined);

  const lab2 = makeLab({ secret: 'node-test', serverHeader: 'nginx/1.24.0', ...FAST });
  const srv2 = await listen(makeApp(lab2));
  let r2;
  for (let i = 0; i < 8; i++) r2 = await request(srv2.port, '/admin/users', { headers: CURL });
  assert.equal(r2.headers.server, 'nginx/1.24.0');
  await lab.close();
  await lab2.close();
  await srv.close();
  await srv2.close();
});

test('Prometheus metrics text exposes counters and store gauge', async () => {
  const lab = makeLab({ secret: 'node-test', ...FAST });
  const srv = await listen(makeApp(lab));
  for (let i = 0; i < 4; i++) await request(srv.port, '/api/data', { headers: CURL });
  await request(srv.port, '/', { headers: HUMAN_HEADERS });
  const text = metricsText(lab.engine, { tarpit_active: lab.pool.size });
  assert.match(text, /cyberlabirinto_requests_total \d+/);
  assert.match(text, /cyberlabirinto_tarpit_total [1-9]/);
  assert.match(text, /cyberlabirinto_block_total [1-9]/);
  assert.match(text, /cyberlabirinto_store_entries \d+/);
  assert.match(text, /cyberlabirinto_tarpit_active \d+/);
  await lab.close();
  await srv.close();
});

test('verifyBot and allow hooks work through the adapter config', async () => {
  const lab = makeLab({
    secret: 'node-test',
    ...FAST,
    allow: (info) => info.path === '/healthz',
    verifyBot: (info) => info.ip === '127.0.0.1' ? true : false,
  });
  const srv = await listen(makeApp(lab));
  const health = await request(srv.port, '/healthz', { headers: CURL });
  assert.equal(health.status, 200);
  assert.match(health.body.toString(), /REAL APP/);
  const bot = await request(srv.port, '/api/data', { headers: CURL });
  assert.equal(bot.status, 200);
  assert.match(bot.body.toString(), /REAL APP/, 'allowlisted health and normal monitor');
  await lab.close();
  await srv.close();
});
