import test from 'node:test';
import assert from 'node:assert/strict';
import { createFetchLabirinto } from '../src/adapters/fetch.js';
import { Engine } from '../src/core/engine.js';

const HUMAN_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'it-IT,it;q=0.9',
  'accept-encoding': 'gzip, deflate, br',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  cookie: 'session=abc',
};
const CURL = { 'user-agent': 'curl/8.5.0', accept: '*/*' };
const FAST = { tarpit: { pageDelay: { min: 0, max: 0 } } };

const humanRequest = (url = 'https://app.example/pricing') => new Request(url, { headers: HUMAN_HEADERS });
const botRequest = (url = 'https://app.example/api/data') => new Request(url, { headers: CURL });

test('fetch adapter passes humans through and injects the honeypot into HTML', async () => {
  const lab = createFetchLabirinto({ secret: 'fetch-test', ...FAST });
  const decision = lab.inspect(humanRequest());
  assert.equal(decision.action, 'pass');
  assert.equal(decision.inject, true);
  const real = new Response('<html><body><h1>REAL</h1></body></html>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', etag: '"x"', 'content-length': '45' },
  });
  const wrapped = await lab.wrap(real, decision);
  const body = await wrapped.text();
  assert.match(body, /REAL/);
  assert.match(body, /\/_[A-Za-z0-9]{5}\/t\/[A-Za-z0-9]{10}/);
  assert.equal(wrapped.headers.get('etag'), null);
  assert.equal(Number(wrapped.headers.get('content-length')), new TextEncoder().encode(body).length);
  lab.close();
});

test('wrap leaves JSON, compressed and non-ok responses alone', async () => {
  const lab = createFetchLabirinto({ secret: 'fetch-test', ...FAST });
  const decision = lab.inspect(humanRequest());
  const json = new Response('{"a":1}', { headers: { 'content-type': 'application/json' } });
  const out = await lab.wrap(json, decision);
  assert.equal(out, json);
  const missing = new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } });
  assert.equal(await lab.wrap(missing, decision), missing);
  lab.close();
});

test('fetch() convenience handler escalates curl to maze then 429', async () => {
  const lab = createFetchLabirinto({ secret: 'fetch-test', ...FAST });
  const handler = async () => new Response('<html><body>REAL API</body></html>', { headers: { 'content-type': 'text/html' } });
  const results = [];
  for (let i = 0; i < 10; i++) {
    const res = await lab.fetch(botRequest(), handler);
    results.push({ status: res.status, body: await res.text(), retryAfter: res.headers.get('retry-after') });
    if (res.status === 429) break;
  }
  assert.equal(results[0].status, 200);
  assert.match(results[0].body, /REAL API/);
  assert.match(results[0].body, /\/_[A-Za-z0-9]{5}\/t\//, 'monitor traffic gets honeypot injection');
  const fake = results.find((r) => r.status === 200 && !r.body.includes('REAL API'));
  assert.ok(fake, 'expected a maze response');
  assert.ok(fake.body.length > 50, 'maze response must have content');
  assert.ok(/"object":"list"|<!doctype html>/i.test(fake.body));
  const blocked = results[results.length - 1];
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.retryAfter) >= 1);
  assert.match(blocked.body, /Too Many Requests/);
  lab.close();
});

test('tarpit streams are bounded, paced and cancellable', async () => {
  const lab = createFetchLabirinto({
    secret: 'fetch-test',
    tarpit: { pageDelay: { min: 0, max: 0 }, bytesPerSecond: 200000, chunkSize: 256, maxBytesPerStream: 700, maxDurationMs: 5000 },
  });
  let decision;
  for (let i = 0; i < 4; i++) {
    decision = lab.inspect(botRequest('https://app.example/export/users.csv'));
    if (decision.action === 'tarpit') break;
  }
  assert.equal(decision.action, 'tarpit');
  assert.ok(decision.page.stream);
  const res = await lab.respond(decision, botRequest());
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  assert.equal(res.headers.get('x-robots-tag').includes('noindex'), true);
  const reader = res.body.getReader();
  let total = 0;
  let text = '';
  const decoder = new TextDecoder();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    text += decoder.decode(value, { stream: true });
    if (total > 700) break;
  }
  await reader.cancel();
  assert.ok(total > 100, `expected some stream data, got ${total}`);
  assert.ok(total <= 700, `stream must be capped, got ${total}`);
  assert.match(text, /id,email,name/);
  lab.close();
});

test('tarpit pages are delayed and contain a fake brand and trap link', async () => {
  const lab = createFetchLabirinto({
    secret: 'fetch-test',
    tarpit: { pageDelay: { min: 30, max: 40 } },
  });
  let decision;
  for (let i = 0; i < 4; i++) {
    decision = lab.inspect(botRequest('https://app.example/admin/users'));
    if (decision.action === 'tarpit') break;
  }
  const start = Date.now();
  const res = await lab.respond(decision, botRequest());
  const elapsed = Date.now() - start;
  assert.ok(elapsed >= 25, `expected delay, got ${elapsed}ms`);
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /\/_[A-Za-z0-9]{5}\/t\//);
  assert.match(body, /costumers|customers|Customers/i);
  lab.close();
});

test('client IP is read from platform headers (cf-connecting-ip / x-forwarded-for)', () => {
  const lab = createFetchLabirinto({ secret: 'fetch-test', ...FAST });
  const mk = (ip) => new Request('https://app.example/', { headers: { ...CURL, 'cf-connecting-ip': ip } });
  const a = lab.inspect(mk('198.51.100.1'));
  const b = lab.inspect(mk('198.51.100.2'));
  assert.notEqual(a.botId, b.botId);
  const c = lab.inspect(new Request('https://app.example/', { headers: { ...CURL, 'x-forwarded-for': '203.0.113.5, 10.0.0.1' } }));
  const d = lab.inspect(new Request('https://app.example/', { headers: { ...CURL, 'x-forwarded-for': '203.0.113.5, 10.0.0.2' } }));
  assert.equal(c.botId, d.botId, 'first X-Forwarded-For entry is the client');
  lab.close();
});

test('blackhole block mode returns the endless check page in the fetch adapter', async () => {
  const lab = createFetchLabirinto({ secret: 'fetch-test', blockMode: 'blackhole', ...FAST });
  let res;
  for (let i = 0; i < 8; i++) res = await lab.fetch(botRequest(), async () => new Response('REAL'));
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /Checking your browser/);
  assert.match(body, /\/_[A-Za-z0-9]{5}\/poll/);
  lab.close();
});

test('identityCookie in wrap adds Set-Cookie without touching the body of non-HTML responses', async () => {
  const lab = createFetchLabirinto({ secret: 'fetch-test', identityCookie: true, ...FAST });
  const decision = lab.inspect(humanRequest('https://app.example/api/real'));
  assert.match(decision.issueSid, /^[A-Za-z0-9]{24}$/);
  const json = new Response('{"real":true}', { headers: { 'content-type': 'application/json' } });
  const out = await lab.wrap(json, decision);
  assert.notEqual(out, json);
  assert.match(out.headers.get('set-cookie'), /^cl_sid=[A-Za-z0-9]{24}; Path=\/; HttpOnly; SameSite=Lax/);
  assert.equal(await out.text(), '{"real":true}');

  // next request with the cookie keeps the same botId even from another IP
  const sid = decision.issueSid;
  const a = lab.inspect(new Request('https://app.example/api/real', { headers: { ...CURL, 'cf-connecting-ip': '198.51.100.1', cookie: 'cl_sid=' + sid } }));
  const b = lab.inspect(new Request('https://app.example/api/real', { headers: { ...CURL, 'cf-connecting-ip': '203.0.113.9', cookie: 'cl_sid=' + sid } }));
  assert.equal(a.botId, b.botId);
  assert.equal(a.issueSid, null);
  lab.close();
});

test('engine and fetch adapter are free of node: imports (edge-safe)', async () => {
  const { readFileSync } = await import('node:fs');
  const files = [
    '../src/core/engine.js', '../src/core/config.js', '../src/core/detector.js', '../src/core/policy.js',
    '../src/core/store.js', '../src/core/hash.js', '../src/core/labyrinth/index.js',
    '../src/core/labyrinth/data.js', '../src/core/labyrinth/html.js', '../src/core/labyrinth/pages.js',
    '../src/core/labyrinth/streams.js', '../src/adapters/fetch.js',
  ];
  for (const f of files) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src), `${f} imports a node: module`);
    assert.ok(!/\bBuffer\b/.test(src.replace(/\/\/.*$/gm, '')), `${f} uses Buffer`);
  }
  const engine = new Engine({ secret: 'edge' });
  assert.equal(engine.inspect({ ip: '1.2.3.4', path: '/', method: 'GET', headers: {} }).action !== undefined, true);
  engine.close();
});
