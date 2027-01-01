import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Reporter, metricsText } from '../src/core/reporter.js';
import { Engine } from '../src/core/engine.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanup = [];
after(async () => { for (const fn of cleanup) { try { await fn(); } catch { /* ignore */ } } });
const ev = (i) => ({ ts: '2026-01-01T00:00:0' + i + '.000Z', event: 'tarpit', botId: 'BOT' + i, score: 50 + i, reasons: [{ id: 'ua.curl', weight: 18 }], method: 'GET', path: '/api/' + i, ua: 'curl/8.5.0' });

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    cleanup.push(() => new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); }));
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); }) }));
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

test('Reporter writes JSONL lines and delivers batched HMAC-signed webhooks with retry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cl-rep-'));
  const file = join(dir, 'events.jsonl');
  const received = [];
  let failFirst = true;
  const srv = await listen(async (req, res) => {
    const raw = await readBody(req);
    received.push({ headers: req.headers, raw });
    if (failFirst) { failFirst = false; res.statusCode = 500; res.end('try again'); return; }
    res.statusCode = 200;
    res.end('ok');
  });
  const secret = 'webhook-secret';
  const rep = new Reporter({
    logFile: file,
    webhook: { url: `http://127.0.0.1:${srv.port}/hook`, secret, batchSize: 2, flushMs: 10, retryBaseMs: 5 },
  });

  for (let i = 0; i < 3; i++) rep.handle(ev(i));
  await rep.close();

  assert.equal(rep.stats.sent, 3, `sent=${rep.stats.sent} failed=${rep.stats.failed}`);
  assert.equal(rep.stats.failed, 0);
  assert.equal(rep.stats.dropped, 0);

  // first batch failed once (500) then retried successfully; second batch went through.
  assert.equal(received.length, 3, 'expected 2 attempts for batch 1 + 1 for batch 2');
  const sigs = new Set();
  for (const r of received) {
    assert.equal(r.headers['content-type'], 'application/json');
    assert.match(r.headers['user-agent'], /^cyber-labirinto\//);
    const expected = 'sha256=' + createHmac('sha256', secret).update(r.raw).digest('hex');
    assert.equal(r.headers['x-cyber-labirinto-signature'], expected);
    sigs.add(r.headers['x-cyber-labirinto-signature']);
  }
  const bodies = received.map((r) => JSON.parse(r.raw.toString()));
  assert.deepEqual(bodies[0].events.map((e) => e.botId), ['BOT0', 'BOT1']);
  assert.deepEqual(bodies[1].events.map((e) => e.botId), ['BOT0', 'BOT1'], 'retry resends the same batch');
  assert.deepEqual(bodies[2].events.map((e) => e.botId), ['BOT2']);
  assert.ok(bodies[0].sent_at);

  assert.ok(existsSync(file));
  const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map((e) => e.botId), ['BOT0', 'BOT1', 'BOT2']);

  await srv.close();
});

test('Reporter drops oldest events when the queue is full and never throws on unreachable webhook', async () => {
  const srv = await listen((req, res) => { res.statusCode = 200; res.end('ok'); });
  const url = `http://127.0.0.1:${srv.port}/hook`;
  const rep = new Reporter({ webhook: { url, batchSize: 10, flushMs: 60000, maxQueue: 2, retryBaseMs: 5 } });
  for (let i = 0; i < 5; i++) rep.handle(ev(i));
  assert.equal(rep.queue.length, 2);
  assert.equal(rep.stats.dropped, 3);
  assert.deepEqual(rep.queue.map((e) => e.botId), ['BOT3', 'BOT4']);
  await rep.close();
  assert.equal(rep.stats.sent, 2);
  await srv.close();

  // now the endpoint is gone: close() must resolve, counting failures
  const deadPort = srv.port;
  const rep2 = new Reporter({ webhook: { url: `http://127.0.0.1:${deadPort}/hook`, flushMs: 5, retryBaseMs: 5 } });
  rep2.handle(ev(9));
  await rep2.close();
  assert.equal(rep2.stats.failed, 1);
  assert.equal(rep2.stats.sent, 0);
});

test('Engine events flow into a Reporter via onEvent, and metricsText stays consistent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cl-rep2-'));
  const file = join(dir, 'events.jsonl');
  const rep = new Reporter({ logFile: file });
  const engine = new Engine({ secret: 'reporter-e2e', onEvent: (e) => rep.handle(e), tarpit: { pageDelay: { min: 0, max: 0 } } });
  for (let i = 0; i < 6; i++) {
    engine.inspect({ ip: '198.51.100.7', path: '/api/data', method: 'GET', headers: { 'user-agent': 'curl/8.5.0', accept: '*/*' } });
  }
  await rep.close();
  const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lines.length >= 3);
  assert.deepEqual([...new Set(lines.map((e) => e.event))], ['monitor', 'tarpit', 'block']);
  for (const e of lines) {
    assert.ok(e.botId && e.ts && Array.isArray(e.reasons));
  }
  const text = metricsText(engine, { tarpit_active: 0 });
  assert.match(text, /cyberlabirinto_events_total [1-9]/);
  assert.match(text, /cyberlabirinto_block_total [1-9]/);
  engine.close();
});
