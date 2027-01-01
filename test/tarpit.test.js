import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { TarpitPool } from '../src/adapters/tarpit.js';

class MockRes extends EventEmitter {
  constructor() {
    super();
    this.headers = {};
    this.statusCode = 200;
    this.chunks = [];
    this.ended = false;
    this.writableEnded = false;
    this.destroyed = false;
    this.backpressure = false;
    this.flushed = false;
  }
  setHeader(k, v) { this.headers[k.toLowerCase()] = v; }
  getHeader(k) { return this.headers[k.toLowerCase()]; }
  removeHeader(k) { delete this.headers[k.toLowerCase()]; }
  flushHeaders() { this.flushed = true; }
  write(chunk) { this.chunks.push(String(chunk)); return !this.backpressure; }
  end(chunk) {
    if (chunk) this.chunks.push(String(chunk));
    this.ended = true;
    this.writableEnded = true;
    this.emit('finish');
  }
  body() { return this.chunks.join(''); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function* forever(text, size = 50) {
  for (;;) yield text.repeat(size).slice(0, size);
}

test('tarpit pool paces output with the global byte budget', async () => {
  const pool = new TarpitPool({ bytesPerSecond: 400, chunkSize: 64, tickMs: 10, maxDurationMs: 5000, maxBytesPerStream: 100000 });
  const res = new MockRes();
  pool.add({ res, generator: forever('x') });
  await sleep(160);
  const written = res.body().length;
  pool.stop();
  assert.ok(written > 0, 'expected some bytes');
  assert.ok(written < 200, `budget should cap bytes, wrote ${written} in 160ms`);
  assert.ok(res.flushed);
  assert.equal(res.headers['cache-control'].includes('no-store'), true);
  assert.equal(res.headers['x-robots-tag'].includes('noindex'), true);
  assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
});

test('tarpit pool stops exactly at maxBytes and ends the response', async () => {
  const pool = new TarpitPool({ bytesPerSecond: 200000, chunkSize: 256, tickMs: 10, maxDurationMs: 5000, maxBytesPerStream: 500 });
  const res = new MockRes();
  pool.add({ res, generator: forever('y', 100), maxBytes: 500 });
  await sleep(60);
  pool.stop();
  assert.equal(res.ended, true);
  assert.equal(res.body().length, 500);
  assert.equal(pool.stats().totalFinished, 1);
});

test('tarpit pool enforces maxDuration', async () => {
  const pool = new TarpitPool({ bytesPerSecond: 100, chunkSize: 10, tickMs: 10, maxDurationMs: 60, maxBytesPerStream: 1000000 });
  const res = new MockRes();
  pool.add({ res, generator: forever('z') });
  await sleep(130);
  pool.stop();
  assert.equal(res.ended, true);
  assert.ok(res.body().length < 50);
});

test('tarpit pool honours backpressure and resumes on drain', async () => {
  const pool = new TarpitPool({ bytesPerSecond: 100000, chunkSize: 32, tickMs: 10, maxDurationMs: 5000, maxBytesPerStream: 100000 });
  const res = new MockRes();
  res.backpressure = true;
  pool.add({ res, generator: forever('a') });
  await sleep(40);
  const pausedAt = res.body().length;
  assert.ok(pausedAt <= 32, `should stop after first backpressured write, got ${pausedAt}`);
  await sleep(50);
  assert.equal(res.body().length, pausedAt, 'no writes while paused');
  res.backpressure = false;
  res.emit('drain');
  await sleep(50);
  assert.ok(res.body().length > pausedAt, 'should resume after drain');
  pool.stop();
});

test('tarpit pool caps concurrency and rejects overflow', async () => {
  const pool = new TarpitPool({ maxConcurrent: 2, bytesPerSecond: 10000, tickMs: 10, maxBytesPerStream: 100000 });
  const r1 = new MockRes();
  const r2 = new MockRes();
  const r3 = new MockRes();
  assert.ok(pool.add({ res: r1, generator: forever('1') }));
  assert.ok(pool.add({ res: r2, generator: forever('2') }));
  assert.equal(pool.add({ res: r3, generator: forever('3') }), null);
  assert.equal(pool.rejected, 1);
  r1.emit('close');
  assert.equal(pool.size, 1);
  assert.ok(pool.add({ res: r3, generator: forever('3') }));
  pool.stop();
  assert.equal(pool.size, 0);
  assert.equal(r2.ended, true);
  assert.equal(r3.ended, true);
});

test('tight budget is shared fairly across connections (rotating cursor, no starvation)', async () => {
  // 2000 B/s with 10 ms ticks = 20 bytes per tick: only one entry can be
  // written per tick. All six connections must still receive data.
  const pool = new TarpitPool({ bytesPerSecond: 2000, chunkSize: 100, tickMs: 10, maxDurationMs: 5000, maxBytesPerStream: 100000 });
  const conns = Array.from({ length: 6 }, () => new MockRes());
  for (const res of conns) assert.ok(pool.add({ res, generator: forever('a', 100) }));
  await sleep(180);
  pool.stop();
  for (let i = 0; i < conns.length; i++) {
    assert.ok(conns[i].body().length >= 20, `connection ${i} starved: ${conns[i].body().length} bytes`);
  }
  const total = conns.reduce((sum, r) => sum + r.body().length, 0);
  assert.ok(total <= 2000 * 0.25 + 200, `budget respected, total=${total}`);
});

test('closing a connection cleans up the generator and stops the timer when idle', async () => {
  const pool = new TarpitPool({ bytesPerSecond: 10000, tickMs: 10, maxBytesPerStream: 100000 });
  let closed = false;
  const gen = (function* () {
    try { for (;;) yield 'q'.repeat(20); } finally { closed = true; }
  })();
  const res = new MockRes();
  pool.add({ res, generator: gen });
  await sleep(30);
  res.emit('close');
  assert.equal(closed, true);
  assert.equal(pool.size, 0);
  await sleep(30);
  assert.equal(pool.timer, null, 'timer must stop when no connections are active');
});

test('a generator that ends immediately finishes the response and does not spin', async () => {
  const pool = new TarpitPool({ bytesPerSecond: 100000, tickMs: 10, maxBytesPerStream: 100000 });
  const res = new MockRes();
  pool.add({ res, generator: (function* () { yield 'one-shot'; })() });
  await sleep(40);
  assert.equal(res.ended, true);
  assert.equal(res.body(), 'one-shot');
  assert.equal(pool.timer, null);
});

test('a throwing generator ends the response without crashing', async () => {
  const pool = new TarpitPool({ bytesPerSecond: 100000, tickMs: 10, maxBytesPerStream: 100000 });
  const res = new MockRes();
  pool.add({ res, generator: (function* () { yield 'ok'; throw new Error('boom'); })() });
  await sleep(40);
  assert.equal(res.ended, true);
  assert.equal(res.body(), 'ok');
  pool.stop();
});
