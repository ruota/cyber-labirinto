import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Engine } from '../src/core/engine.js';
import { BoundedStore } from '../src/core/store.js';
import rules from '../src/core/rules.generated.js';
import fakeData from '../src/core/labyrinth/fake_data.generated.js';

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
const GOOGLEBOT = { ...HUMAN_HEADERS, 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' };

function make(extra = {}) {
  let t = Date.UTC(2026, 0, 1, 12, 0, 0);
  const engine = new Engine({ secret: 'test-secret', now: () => t, ...extra });
  return {
    engine,
    now: () => t,
    advance: (ms) => { t += ms; },
    human: (over = {}) => ({ ip: '203.0.113.5', path: '/pricing', method: 'GET', headers: HUMAN_HEADERS, ...over }),
    bot: (over = {}) => ({ ip: '198.51.100.7', path: '/api/data', method: 'GET', headers: CURL, ...over }),
  };
}

test('human navigation passes with zero score', () => {
  const { engine, human } = make();
  const d = engine.inspect(human());
  assert.equal(d.action, 'pass');
  assert.equal(d.score, 0);
  assert.deepEqual(d.reasons, []);
  assert.equal(d.inject, true);
});

test('a single curl request is monitored, repeated ones escalate to tarpit and block', () => {
  const { engine, bot } = make();
  const actions = [];
  let first;
  for (let i = 0; i < 6; i++) {
    const d = engine.inspect(bot());
    if (i === 0) first = d;
    actions.push(d.action);
  }
  assert.equal(first.action, 'monitor');
  assert.equal(first.score, 23);
  assert.deepEqual(first.reasons.map((r) => r.id), ['ua.curl', 'session.noCookies']);
  assert.ok(actions.includes('tarpit'), `expected tarpit in ${actions}`);
  assert.ok(actions.includes('block'), `expected block in ${actions}`);
  assert.deepEqual(actions, ['monitor', 'tarpit', 'tarpit', 'block', 'block', 'block']);
});

test('tarpit decision carries a fake page, block carries retry-after and no page in deny mode', () => {
  const { engine, bot } = make();
  engine.inspect(bot({ path: '/admin/users' }));
  const tarpit = engine.inspect(bot({ path: '/admin/users' }));
  assert.equal(tarpit.action, 'tarpit');
  assert.ok(tarpit.page);
  assert.equal(tarpit.page.status, 200);
  assert.match(tarpit.page.body, /<html/i);
  assert.ok(tarpit.page.body.includes(engine.cfg.trapPrefix + 't/'));

  let blocked;
  for (let i = 0; i < 4 && !blocked; i++) {
    const d = engine.inspect(bot());
    if (d.action === 'block') blocked = d;
  }
  assert.ok(blocked, 'expected a block decision');
  assert.equal(blocked.action, 'block');
  assert.equal(blocked.mode, 'deny');
  assert.equal(blocked.page, undefined);
  assert.ok(blocked.retryAfterSec >= 1);
  assert.ok(blocked.blockUntil > engine.now());
  assert.equal(blocked.offense, 1);

  const fast = engine.inspect(bot());
  assert.equal(fast.action, 'block');
  assert.deepEqual(fast.reasons, []);
  assert.equal(fast.offense, 1, 'offense must not grow while already blocked');
});

test('block duration doubles on repeat offenses and is capped', () => {
  const { engine, bot, advance, now } = make({ thresholds: { blockBaseMs: 1000, blockMaxMs: 3000, halfLifeMs: 600000 } });
  const info = bot();
  const id = engine.botId({ ip: info.ip, ua: CURL['user-agent'] });
  const rec = () => ({
    score: 200, lastScoreAt: now(), firstSeen: now(), lastSeen: now(), requests: 0,
    window: { start: now(), count: 0 }, times: [], paths: [], notFound: 0, total: 0,
    offenses: 0, blockedUntil: 0, lastEventAt: 0, lastEventAction: '',
  });
  engine.store.set(id, rec());
  const b1 = engine.inspect(info);
  assert.equal(b1.offense, 1);
  assert.equal(b1.blockUntil - now(), 1000);
  advance(1010);
  engine.store.get(id).score = 200;
  engine.store.get(id).lastScoreAt = now();
  const b2 = engine.inspect(info);
  assert.equal(b2.offense, 2);
  assert.equal(b2.blockUntil - now(), 2000);
  advance(2010);
  engine.store.get(id).score = 200;
  engine.store.get(id).lastScoreAt = now();
  const b3 = engine.inspect(info);
  assert.equal(b3.offense, 3);
  assert.equal(b3.blockUntil - now(), 3000);
  advance(3010);
  engine.store.get(id).score = 200;
  engine.store.get(id).lastScoreAt = now();
  const b4 = engine.inspect(info);
  assert.equal(b4.offense, 4);
  assert.equal(b4.blockUntil - now(), 3000, 'duration capped at blockMaxMs');
});

test('score decays with the configured half-life', () => {
  const { engine, human, advance, now } = make();
  const info = human();
  const id = engine.botId({ ip: info.ip, ua: HUMAN_HEADERS['user-agent'] });
  engine.store.set(id, {
    score: 100, lastScoreAt: now(), firstSeen: now(), lastSeen: now(), requests: 0,
    window: { start: now(), count: 0 }, times: [], paths: [], notFound: 0, total: 0,
    offenses: 0, blockedUntil: 0, lastEventAt: 0, lastEventAction: '',
  });
  advance(rules.presets.balanced.halfLifeMs);
  const d = engine.inspect(info);
  assert.ok(Math.abs(d.score - 50) < 0.001, `expected ~50, got ${d.score}`);
});

test('vulnerability probes get path weights and fake Googlebot probing /.env is caught', () => {
  const { engine, human } = make();
  const probe = engine.inspect(human({ path: '/.env' }));
  assert.ok(probe.reasons.some((r) => r.id === 'path.env' && r.weight === 45));

  const fake = engine.inspect({ ip: '203.0.113.77', path: '/.env', method: 'GET', headers: GOOGLEBOT });
  assert.ok(fake.reasons.some((r) => r.id === 'ua.fakeGoodBot'));
  assert.ok(fake.score >= 45);
  assert.notEqual(fake.action, 'pass');
});

test('declared good bots are allowed when they behave, unless verifyBot rejects them', () => {
  const { engine } = make();
  const ok = engine.inspect({ ip: '203.0.113.88', path: '/pricing', method: 'GET', headers: GOOGLEBOT });
  assert.equal(ok.action, 'pass');
  assert.equal(ok.score, 0);
  assert.equal(ok.goodBot, true);

  const strict = make({ verifyBot: () => false });
  const fake = strict.engine.inspect({ ip: '203.0.113.89', path: '/', method: 'GET', headers: GOOGLEBOT });
  assert.ok(fake.reasons.some((r) => r.id === 'ua.fakeGoodBot'));
  assert.notEqual(fake.action, 'pass');
});

test('AI crawlers are a distinct signal and never treated as good bots', () => {
  const { engine } = make();
  const gpt = { ...HUMAN_HEADERS, 'user-agent': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)' };
  const d = engine.inspect({ ip: '203.0.113.90', path: '/blog', method: 'GET', headers: gpt });
  const ai = d.reasons.find((r) => r.id === 'ua.ai_crawler');
  assert.ok(ai, 'expected ua.ai_crawler reason');
  assert.equal(ai.weight, 25);
  assert.notEqual(d.action, 'pass');

  const ext = engine.inspect({
    ip: '203.0.113.91', path: '/blog', method: 'GET',
    headers: { ...HUMAN_HEADERS, 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Applebot-Extended' },
  });
  assert.ok(ext.reasons.some((r) => r.id === 'ua.ai_crawler'), 'Applebot-Extended is an AI crawler');

  const bing = engine.inspect({ ip: '203.0.113.92', path: '/blog', method: 'GET', headers: { ...HUMAN_HEADERS, 'user-agent': 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)' } });
  assert.equal(bing.goodBot, true, 'Bingbot stays a verified good bot');
  assert.equal(bing.action, 'pass');
});

test('trap namespace and legacy clh_ credentials are decisive signals', () => {
  const { engine, human } = make();
  const trap = engine.inspect(human({ path: engine.cfg.trapPrefix + 't/abcDEF123456' }));
  assert.ok(trap.reasons.some((r) => r.id === 'honeytoken.trap' && r.weight === 80));
  assert.equal(trap.action, 'tarpit');

  const cred = engine.inspect(human({ ip: '203.0.113.55', path: '/api/v1/users', query: 'api_key=clh_live_abcdef123456' }));
  assert.ok(cred.reasons.some((r) => r.id === 'credential.reuse' && r.weight === 150));
  assert.equal(cred.action, 'block');

  const header = engine.inspect(human({ ip: '203.0.113.56', path: '/api/v1/me', headers: { ...HUMAN_HEADERS, authorization: 'Bearer clh_test_0123456789abcdef' } }));
  assert.ok(header.reasons.some((r) => r.id === 'credential.reuse'));
  assert.equal(header.action, 'block');
});

test('issued credentials are realistic (no marker) and reuse is detected via the registry', () => {
  const { engine, human } = make();
  const page = engine.labyrinth.respond({ botId: 'MAZE-BOT-0001', path: '/.env', method: 'GET', state: {} });
  assert.ok(!/clh_/.test(page.body), 'issued secrets must not carry a marker');
  const dbPassword = /DB_PASSWORD=([^\s]+)/.exec(page.body)[1];
  const awsSecret = /AWS_SECRET_ACCESS_KEY=([^\s]+)/.exec(page.body)[1];
  const stripeKey = /STRIPE_KEY=([^\s]+)/.exec(page.body)[1];
  assert.ok(dbPassword.length >= 20 && !dbPassword.includes('='));
  assert.ok(awsSecret.length >= 30);
  assert.match(stripeKey, /^sk_live_[A-Za-z0-9]{24}$/);
  assert.ok(engine.metrics().issuedCredentials >= 4);

  // A bot that tries the stolen DB password against a real endpoint is blocked.
  const reuse = engine.inspect(human({ ip: '203.0.113.70', path: '/api/v1/db', headers: { ...HUMAN_HEADERS, authorization: 'Bearer ' + dbPassword } }));
  assert.ok(reuse.reasons.some((r) => r.id === 'credential.reuse'));
  assert.equal(reuse.action, 'block');

  // Same for a query parameter and an x-api-key header carrying the AWS secret.
  const reuse2 = engine.inspect(human({ ip: '203.0.113.71', path: '/api/v1/aws', query: 'secret=' + encodeURIComponent(awsSecret) }));
  assert.ok(reuse2.reasons.some((r) => r.id === 'credential.reuse'));

  // A random credential that was never issued is not a honeytoken.
  const random = make();
  const clean = random.engine.inspect(random.human({ ip: '203.0.113.72', path: '/api/v1/me', headers: { ...HUMAN_HEADERS, authorization: 'Bearer ' + ['sk', 'live', 'Z'.repeat(24)].join('_') } }));
  assert.ok(!clean.reasons.some((r) => r.id === 'credential.reuse'));
  assert.equal(clean.action, 'pass');
});

test('allowlist, ignorePaths and protectPaths are respected', () => {
  const a = make({ allow: (info) => info.path === '/health' });
  const allowed = a.engine.inspect(a.bot({ path: '/health' }));
  assert.equal(allowed.action, 'pass');
  assert.equal(allowed.allowlisted, true);

  const i = make({ ignorePaths: ['/static/'] });
  const ignored = i.engine.inspect(i.bot({ path: '/static/app.js' }));
  assert.equal(ignored.action, 'pass');
  assert.equal(ignored.ignored, true);
  assert.equal(ignored.inject, false);

  const p = make({ protectPaths: ['/admin'] });
  const out = p.engine.inspect(p.bot({ path: '/public' }));
  assert.equal(out.action, 'pass');
  assert.equal(out.inject, false);
  const inside = p.engine.inspect(p.bot({ path: '/admin/users' }));
  assert.ok(inside.reasons.some((r) => r.id === 'path.probe'));
  assert.equal(inside.score, 29);
});

test('monitor mode never interferes but reports what it would have done', () => {
  const { engine, bot } = make({ mode: 'monitor' });
  const actions = new Set();
  let wouldBe = new Set();
  for (let i = 0; i < 10; i++) {
    const d = engine.inspect(bot());
    actions.add(d.action);
    if (d.shadowWouldBe) wouldBe.add(d.shadowWouldBe);
  }
  assert.deepEqual([...actions], ['monitor']);
  assert.ok(wouldBe.has('tarpit'));
  assert.ok(wouldBe.has('block'));
  assert.ok(engine.metrics().shadowTarpit > 0);
  assert.ok(engine.metrics().shadowBlock > 0);
  assert.equal(engine.metrics().tarpit, 0);
  assert.equal(engine.metrics().block, 0);
});

test('behaviour signals: velocity, regular timing, 404 rate, path diversity', () => {
  const high = { suspect: 5000, tarpit: 6000, block: 7000 };
  const v = make({ thresholds: high });
  let last;
  for (let n = 0; n < 20; n++) {
    last = v.engine.inspect(v.human({ path: '/pricing' }));
    v.advance(50);
  }
  const vel = last.reasons.find((r) => r.id === 'behavior.velocity');
  assert.ok(vel, 'expected velocity signal');
  assert.equal(vel.weight, 40);

  const r = make({ thresholds: high });
  let reg;
  for (let n = 0; n < 7; n++) {
    reg = r.engine.inspect(r.human({ ip: '203.0.113.60', path: '/' + n }));
    r.advance(500);
  }
  assert.ok(reg.reasons.some((x) => x.id === 'behavior.regularTiming'));

  const nf = make({ thresholds: high });
  const info = nf.human({ ip: '203.0.113.61' });
  const id = nf.engine.botId({ ip: info.ip, ua: HUMAN_HEADERS['user-agent'] });
  for (let n = 0; n < 5; n++) nf.engine.inspect(info);
  for (let n = 0; n < 5; n++) nf.engine.recordResponse(id, 404);
  const after = nf.engine.inspect(info);
  assert.ok(after.reasons.some((x) => x.id === 'behavior.notFoundRate'));

  const pd = make({ thresholds: high });
  let lastPd;
  for (let n = 0; n < 20; n++) {
    lastPd = pd.engine.inspect(pd.human({ ip: '203.0.113.62', path: '/p-' + n }));
    pd.advance(1);
  }
  assert.ok(lastPd.reasons.some((x) => x.id === 'behavior.pathDiversity'));
});

test('events are emitted on escalation, carry reasons and are throttled while blocked', () => {
  const events = [];
  const { engine, bot, advance } = make({ onEvent: (e) => events.push(e), includeIp: true });
  for (let i = 0; i < 6; i++) engine.inspect(bot({ path: '/api/data' }));
  const names = events.map((e) => e.event);
  assert.ok(names.includes('monitor'));
  assert.ok(names.includes('tarpit'));
  assert.ok(names.includes('block'));
  const blockEvents = events.filter((e) => e.event === 'block');
  assert.equal(blockEvents.length, 1, 'repeated blocks within 5s must be throttled');
  assert.equal(blockEvents[0].ip, '198.51.100.7');
  assert.ok(blockEvents[0].botId);
  assert.ok(Array.isArray(blockEvents[0].reasons));
  advance(6000);
  engine.inspect(bot());
  assert.ok(events.filter((e) => e.event === 'block').length >= 1);
});

test('blockMode blackhole serves an endless fake check page instead of 429', () => {
  const { engine, bot } = make({ blockMode: 'blackhole' });
  let d;
  for (let i = 0; i < 6; i++) d = engine.inspect(bot());
  assert.equal(d.action, 'block');
  assert.equal(d.mode, 'blackhole');
  assert.ok(d.page);
  assert.match(d.page.body, /Checking your browser/);
  assert.ok(d.page.body.includes(engine.cfg.trapPrefix + 'poll'));
});

test('blockMode tarpit keeps serving maze pages for blocked bots instead of 429', () => {
  const { engine, bot } = make({ blockMode: 'tarpit' });
  let d;
  for (let i = 0; i < 8; i++) d = engine.inspect(bot({ path: '/admin/users' }));
  assert.equal(d.action, 'block');
  assert.equal(d.mode, 'tarpit');
  assert.ok(d.page, 'expected a fake page');
  assert.equal(d.page.kind, 'users');
  assert.match(d.page.body, /Customers/);
  assert.ok(d.retryAfterSec >= 1);
});

test('browser page load with many static assets never traps a human (burst/NAT safety)', () => {
  const { engine, human, advance } = make();
  // one HTML navigation
  const page = engine.inspect(human({ path: '/pricing' }));
  assert.equal(page.action, 'pass');
  // 45 subresources in ~1s, some without cookies (e.g. CDN/cookieless) — all with browser headers
  const assets = ['.js', '.css', '.png', '.woff2', '.svg', '.jpg', '.webp', '.ico', '.map'];
  for (let i = 0; i < 45; i++) {
    const headers = { ...HUMAN_HEADERS, 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'same-origin' };
    if (i % 3 === 0) delete headers.cookie;
    const d = engine.inspect(human({ path: `/assets/app-${i}${assets[i % assets.length]}`, headers }));
    assert.equal(d.action, 'pass', `asset ${i} must pass, got ${d.action} score ${d.score}`);
    assert.ok(d.score < 20, `asset ${i} score too high: ${d.score}`);
    advance(20);
  }
  // the next navigation is still a clean human
  const again = engine.inspect(human({ path: '/pricing' }));
  assert.equal(again.action, 'pass');
  assert.equal(again.score, 0);
  const rec = engine.store.get(engine.botId({ ip: '203.0.113.5', ua: HUMAN_HEADERS['user-agent'] }));
  assert.equal(rec.window.count, 2, 'only non-static requests count toward velocity');
});

test('CORS preflight without cookies is not penalised; API bursts still escalate', () => {
  const { engine, human, advance } = make();
  const pre = { ...HUMAN_HEADERS, 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin', origin: 'https://app.example' };
  delete pre.cookie;
  const p = engine.inspect(human({ path: '/api/v1/users', method: 'OPTIONS', headers: pre }));
  assert.equal(p.action, 'pass');
  assert.ok(!p.reasons.some((r) => r.id === 'session.noCookies'));
  // a scripted client calling the API repeatedly with browser headers (cookies included)
  const actions = [];
  for (let i = 0; i < 20; i++) {
    actions.push(engine.inspect(human({ ip: '203.0.113.44', path: '/api/v1/users', headers: { ...HUMAN_HEADERS, accept: 'application/json' } })).action);
    advance(50);
  }
  assert.ok(actions.includes('tarpit'), `API burst should be trapped: ${actions.join(',')}`);
});

test('path probes on static extensions are still detected and tarpitted', () => {
  const { engine } = make();
  const d = engine.inspect({ ip: '198.51.100.60', path: '/backup-db.zip', method: 'GET', headers: CURL });
  assert.ok(d.reasons.some((r) => r.id === 'path.backup'));
  assert.equal(d.action, 'tarpit');
  // static subresources never contribute velocity or no-cookie signals, even
  // for curl (which is still scored on its UA and eventually tarpitted)
  for (let i = 0; i < 30; i++) {
    const r = engine.inspect({ ip: '198.51.100.61', path: `/app-${i % 4}.js`, method: 'GET', headers: CURL });
    assert.ok(!r.reasons.some((x) => x.id === 'behavior.velocity'), 'no velocity on static');
    assert.ok(!r.reasons.some((x) => x.id === 'session.noCookies'), 'no cookie signal on static');
  }
});

test('404 ratio ignores static subresources', () => {
  const high = { suspect: 5000, tarpit: 6000, block: 7000 };
  const { engine, human, now } = make({ thresholds: high });
  const info = human({ ip: '203.0.113.65' });
  const id = engine.botId({ ip: info.ip, ua: HUMAN_HEADERS['user-agent'] });
  for (let n = 0; n < 6; n++) engine.inspect(info);
  for (let n = 0; n < 10; n++) engine.recordResponse(id, 404, `/missing-${n}.png`);
  const after = engine.inspect(info);
  assert.ok(!after.reasons.some((x) => x.id === 'behavior.notFoundRate'));
  for (let n = 0; n < 5; n++) engine.recordResponse(id, 404, `/missing-${n}`);
  const after2 = engine.inspect(info);
  assert.ok(after2.reasons.some((x) => x.id === 'behavior.notFoundRate'));
});

test('BoundedStore caps entries, expires records, refreshes LRU on get', () => {
  let t = 1000;
  const store = new BoundedStore({ maxEntries: 3, ttlMs: 100, sweepIntervalMs: 0, now: () => t });
  store.set('a', 1);
  store.set('b', 2);
  store.set('c', 3);
  assert.equal(store.get('a'), 1); // refresh a, b is now oldest
  store.set('d', 4);
  assert.equal(store.size, 3);
  assert.equal(store.get('b'), undefined);
  assert.equal(store.evictions, 1);
  assert.equal(store.get('a'), 1);
  t += 150;
  assert.equal(store.get('a'), undefined);
  assert.ok(store.expirations >= 1);
  store.set('e', 5);
  store.set('f', 6, 10);
  t += 20;
  assert.ok(store.sweep() >= 1);
  assert.equal(store.get('e'), 5);
  assert.equal(store.get('f'), undefined);
  store.close();
});

test('rules and fake data copies are in sync across JSON, JS and Python', () => {
  const jsonRules = JSON.parse(readFileSync(new URL('../rules/detection.json', import.meta.url), 'utf8'));
  const pyRules = JSON.parse(readFileSync(new URL('../python/cyberlabirinto/rules.json', import.meta.url), 'utf8'));
  const jsonData = JSON.parse(readFileSync(new URL('../rules/fake_data.json', import.meta.url), 'utf8'));
  const pyData = JSON.parse(readFileSync(new URL('../python/cyberlabirinto/fake_data.json', import.meta.url), 'utf8'));
  assert.deepEqual(rules, jsonRules);
  assert.deepEqual(jsonRules, pyRules);
  assert.deepEqual(fakeData, jsonData);
  assert.deepEqual(jsonData, pyData);
});

test('unknown preset and invalid config throw clear errors', () => {
  assert.throws(() => new Engine({ preset: 'nope' }), /unknown preset/);
  assert.throws(() => new Engine({ mode: 'wat' }), /invalid mode/);
  assert.throws(() => new Engine({ blockMode: 'wat' }), /invalid blockMode/);
  assert.throws(() => new Engine({ maxEntries: 0 }), /positive number/);
});

test('suspicion state is keyed by client identity and isolates bots from humans', () => {
  const { engine } = make();
  for (let i = 0; i < 5; i++) engine.inspect({ ip: '198.51.100.20', path: '/api', method: 'GET', headers: CURL });
  const human = engine.inspect({ ip: '203.0.113.5', path: '/pricing', method: 'GET', headers: HUMAN_HEADERS });
  assert.equal(human.action, 'pass');
  assert.equal(human.score, 0);
  const otherBot = engine.inspect({ ip: '198.51.100.21', path: '/api', method: 'GET', headers: CURL });
  assert.equal(otherBot.action, 'monitor', 'different IP means different identity');
});
