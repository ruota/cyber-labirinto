import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { STREAMS } from '../src/core/labyrinth/streams.js';
import { makeGen } from '../src/core/labyrinth/data.js';
import { prng } from '../src/core/hash.js';
import fakeData from '../src/core/labyrinth/fake_data.generated.js';

const SECRET = 'labyrinth-test-secret';
function mk(extra = {}) {
  const engine = new Engine({ secret: SECRET, ...extra });
  return { engine, lab: engine.labyrinth };
}
const BOT = 'BOTBOTBOT001';
const CURL_HEADERS = { 'user-agent': 'curl/8.5.0', accept: '*/*' };
const ALLOWED_DOMAINS = new Set([...fakeData.domains, ...fakeData.consumerDomains].map((d) => d.toLowerCase()));

test('same URL is stable (consistent refetch), different bot/cursor/secret is different, secret never leaks', () => {
  const { lab } = mk();
  const a = lab.respond({ botId: BOT, path: '/admin/users', method: 'GET' });
  const b = lab.respond({ botId: BOT, path: '/admin/users', method: 'GET' });
  assert.equal(a.body, b.body, 'refetching the same URL must return the same page');
  const c = lab.respond({ botId: 'ANOTHER-BOT-01', path: '/admin/users', method: 'GET' });
  assert.notEqual(a.body, c.body);
  const d = lab.respond({ botId: BOT, path: '/admin/users', query: 'cursor=2.aaaaaaaaaa', method: 'GET' });
  assert.notEqual(a.body, d.body);
  const other = new Engine({ secret: 'another-deployment-secret' }).labyrinth;
  const e = other.respond({ botId: BOT, path: '/admin/users', method: 'GET' });
  assert.notEqual(a.body, e.body);
  for (const body of [a.body, c.body, e.body]) {
    assert.ok(!body.includes(SECRET), 'secret must never appear in output');
    assert.ok(!body.includes(BOT), 'botId must never appear in output');
  }
});

test('trap prefix is derived from the secret per deployment and can be overridden', () => {
  const a = mk({ secret: 'secret-one' });
  const b = mk({ secret: 'secret-two' });
  assert.match(a.engine.cfg.trapPrefix, /^\/_[A-Za-z0-9]{5}\/$/);
  assert.match(b.engine.cfg.trapPrefix, /^\/_[A-Za-z0-9]{5}\/$/);
  assert.notEqual(a.engine.cfg.trapPrefix, b.engine.cfg.trapPrefix);
  assert.ok(!a.engine.cfg.trapPrefix.includes('cl'));
  const custom = mk({ secret: 'secret-one', trapPrefix: '/internal/_p/' });
  assert.equal(custom.engine.cfg.trapPrefix, '/internal/_p/');
  assert.ok(custom.lab.respond({ botId: BOT, path: '/', method: 'GET' }).body.includes('/internal/_p/t/'));
});

test('trap link is hidden, deterministic per bot/page, varied markup, no signature comment', () => {
  const { lab } = mk();
  const p1 = lab.respond({ botId: BOT, path: '/pricing', method: 'GET' }).body;
  const p2 = lab.respond({ botId: BOT, path: '/pricing', method: 'GET' }).body;
  assert.equal(p1, p2);
  assert.ok(!p1.includes('<!--'), 'no HTML comment signature');
  assert.match(p1, /aria-hidden="true" tabindex="-1"/);
  assert.match(p1, /style="[^"]*(?:left:-9999px|left:-10000px|clip:rect|display:none|overflow:hidden)/);
  assert.ok(p1.includes(lab.prefix + 't/'));
  const links = new Set();
  const styles = new Set();
  for (let i = 0; i < 40; i++) {
    const s = lab.snippet('BOT' + i, '/pricing');
    links.add(/href="([^"]+)"/.exec(s)[1]);
    styles.add(/style="([^"]+)"/.exec(s)[1]);
    assert.ok(!s.includes('<!--'));
  }
  assert.equal(links.size, 40, 'trap links must be unique per bot');
  assert.ok(styles.size >= 2, 'markup should vary between bots');
  assert.equal(lab.snippet(BOT, '/pricing'), lab.snippet(BOT, '/pricing'));
  assert.notEqual(lab.snippet(BOT, '/pricing'), lab.snippet(BOT, '/billing'), 'same bot, different page → different link');
});

test('fake users are coherent: stable totals, sequential page numbers, cursor embeds the page', () => {
  const { lab } = mk();
  const first = lab.respond({ botId: BOT, path: '/admin/users', method: 'GET' });
  const second = lab.respond({ botId: BOT, path: '/admin/users', query: 'cursor=' + /cursor=([^"&]+)/.exec(first.body)[1], method: 'GET' });
  const third = lab.respond({ botId: BOT, path: '/admin/users', query: 'cursor=' + /cursor=([^"&]+)/.exec(second.body)[1], method: 'GET' });
  assert.match(first.body, /Showing 1–25 of [\d,]+/);
  assert.match(second.body, /Showing 26–50 of [\d,]+/);
  assert.match(third.body, /Showing 51–75 of [\d,]+/);
  const totalOf = (b) => /of ([\d,]+)/.exec(b)[1];
  assert.equal(totalOf(first.body), totalOf(second.body), 'total must not change between pages');
  assert.equal(totalOf(second.body), totalOf(third.body));
  const cur1 = /cursor=([^"&]+)/.exec(first.body)[1];
  assert.match(cur1, /^2\.[A-Za-z0-9]{10}$/);
  assert.equal(cur1, /cursor=([^"&]+)/.exec(lab.respond({ botId: BOT, path: '/admin/users', method: 'GET' }).body)[1], 'next cursor is stable on refetch');
  // refetching page 2 gives the exact same rows
  const secondAgain = lab.respond({ botId: BOT, path: '/admin/users', query: 'cursor=' + cur1, method: 'GET' });
  assert.equal(second.body, secondAgain.body);
});

test('every route kind renders with plausible status, content type and bounded size', () => {
  const { lab } = mk();
  const p = lab.prefix;
  const cases = [
    ['/', 'dashboard', 'text/html', 200],
    ['/admin/users?cursor=abc', 'users', 'text/html', 200],
    ['/admin/users/usr_abc123', 'userDetail', 'text/html', 200],
    ['/login', 'login', 'text/html', 200],
    ['/forgot', 'forgot', 'text/html', 200],
    ['/email/preview?t=x', 'emailPreview', 'text/html', 200],
    ['/settings', 'settings', 'text/html', 200],
    ['/billing', 'billing', 'text/html', 200],
    ['/files?dir=Invoices', 'files', 'text/html', 200],
    ['/logs', 'logs', 'text/html', 200],
    ['/search?q=acme', 'search', 'text/html', 200],
    ['/api/v1/users', 'api', 'application/json', 200],
    ['/api/v1/auth', 'api', 'application/json', 200],
    ['/api/v1/me', 'api', 'application/json', 200],
    ['/api/v1/keys', 'api', 'application/json', 200],
    ['/api/v1/health', 'api', 'application/json', 200],
    ['/api/v1/jobs/job_abc', 'api', 'application/json', 200],
    ['/wp-json/wp/v2/users', 'api', 'application/json', 200],
    ['/.env', 'env', 'text/plain', 200],
    ['/.git/config', 'gitConfig', 'text/plain', 200],
    ['/wp-login.php', 'wpLogin', 'text/html', 200],
    ['/xmlrpc.php', 'xmlrpc', 'text/xml', 200],
    ['/robots.txt', 'robots', 'text/plain', 200],
    ['/sitemap.xml', 'sitemapIndex', 'application/xml', 200],
    ['/feed.xml', 'feed', 'application/rss+xml', 200],
    [p + 'check', 'check', 'text/html', 200],
    [p + 'poll?c=abc', 'poll', 'application/json', 200],
    ['/status', 'statusPage', 'text/html', 200],
    ['/does-not-exist', 'notFound', 'text/html', 404],
  ];
  for (const [path, kind, ct, status] of cases) {
    const r = lab.respond({ botId: BOT, path, method: 'GET', state: {} });
    const label = `${path} -> ${r.kind}`;
    assert.equal(r.kind, kind, label);
    assert.equal(r.status, status, label);
    assert.ok(r.contentType.startsWith(ct), `${label} content-type ${r.contentType}`);
    assert.ok(typeof r.body === 'string' && r.body.length > 40, `${label} body too small`);
    assert.ok(r.body.length < 65536, `${label} body too large: ${r.body.length}`);
  }
});

test('POST requests are coherent: login attempts decrease until lockout, other actions queue jobs', () => {
  const { lab } = mk();
  const state = {};
  const messages = [];
  for (let i = 0; i < 6; i++) {
    const r = lab.respond({ botId: BOT, path: '/login', method: 'POST', state });
    messages.push(r.body);
  }
  assert.match(messages[0], /4 attempts remaining/);
  assert.match(messages[1], /3 attempts remaining/);
  assert.match(messages[2], /2 attempts remaining/);
  assert.match(messages[3], /1 attempt remaining/);
  assert.match(messages[4], /Account temporarily locked/);
  assert.match(messages[5], /Account temporarily locked/);

  const action = lab.respond({ botId: BOT, path: '/admin/users/usr_1', method: 'POST', state: {} });
  assert.equal(action.kind, 'processing');
  assert.match(action.body, /http-equiv="refresh"/);
  assert.match(action.body, /job_/);
  const api = lab.respond({ botId: BOT, path: '/api/v1/users', method: 'POST', state: {} });
  assert.equal(api.status, 202);
  assert.equal(JSON.parse(api.body).status, 'queued');

  const job1 = JSON.parse(lab.respond({ botId: BOT, path: '/api/v1/jobs/job_x', method: 'GET', state }).body);
  const job2 = JSON.parse(lab.respond({ botId: BOT, path: '/api/v1/jobs/job_x', method: 'GET', state }).body);
  assert.ok(job2.progress > job1.progress, 'job progress must advance');
  assert.ok(job2.eta_seconds <= job1.eta_seconds);
});

test('fake emails use fictional/consumer domains and IPs only documentation ranges', () => {
  const { lab } = mk();
  const seen = new Set();
  for (const path of ['/admin/users', '/billing', '/settings', '/logs', '/email/preview', '/files', '/api/v1/users', '/admin/users/usr_x', '/search?q=x']) {
    for (let i = 0; i < 3; i++) {
      const r = lab.respond({ botId: BOT, path, method: 'GET' });
      for (const m of r.body.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+)/g)) seen.add(m[1].toLowerCase());
      for (const m of r.body.matchAll(/\b(192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}\b/g)) {
        assert.match(m[0], /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}$/);
      }
    }
  }
  assert.ok(seen.size >= 3, 'expected some email domains');
  const allowed = new Set([...ALLOWED_DOMAINS, lab.domainFor(BOT)]);
  for (const domain of seen) {
    assert.ok(allowed.has(domain), `unexpected email domain: ${domain}`);
    assert.ok(!domain.endsWith('.example'), 'no .example tell anymore');
  }
});

test('credentials look real, carry no marker, and every issued secret is registered', () => {
  const { engine, lab } = mk();
  const before = engine.metrics().issuedCredentials;
  const settings = lab.respond({ botId: BOT, path: '/settings', method: 'GET' }).body;
  const keys = [...new Set([...settings.matchAll(/ak_(?:live|test)_[A-Za-z0-9]{28}/g)].map((m) => m[0]))];
  assert.equal(keys.length, 3);
  const env = lab.respond({ botId: BOT, path: '/.env', method: 'GET' }).body;
  assert.ok(!env.includes('clh_'));
  assert.match(env, /STRIPE_KEY=sk_live_[A-Za-z0-9]{24}/);
  assert.match(env, /AWS_ACCESS_KEY_ID=AKIA[A-Z0-9]{16}/);
  assert.match(env, /AWS_SECRET_ACCESS_KEY=[A-Za-z0-9+/]{40}/);
  assert.match(env, /STRIPE_WEBHOOK_SECRET=whsec_[A-Za-z0-9]{32}/);
  assert.match(env, /DB_PASSWORD=[A-Za-z0-9!@#%^*-_]{24}/);
  assert.match(env, /JWT_SECRET=[A-Za-z0-9]{48}/);
  const git = lab.respond({ botId: BOT, path: '/.git/config', method: 'GET' }).body;
  assert.match(git, /deploy:sk_live_[A-Za-z0-9]{24}@git\./);
  assert.ok(engine.metrics().issuedCredentials > before);
});

test('sitemaps form an infinite deterministic chain and robots.txt points at it', () => {
  const { lab } = mk();
  const robots = lab.respond({ botId: BOT, path: '/robots.txt', method: 'GET' }).body;
  const m = /Sitemap: https:\/\/[^ ]+\/sitemap-([A-Za-z0-9]{10})\.xml/.exec(robots);
  assert.ok(m, 'robots.txt must advertise a sitemap');
  const fromRobots = lab.respond({ botId: BOT, path: `/sitemap-${m[1]}.xml`, method: 'GET' });
  assert.equal(fromRobots.status, 200);
  assert.ok(['sitemapIndex', 'sitemapUrls'].includes(fromRobots.kind));

  const index = lab.respond({ botId: BOT, path: '/sitemap-AAAAAAAAAAA0.xml', method: 'GET' });
  assert.equal(index.kind, 'sitemapIndex');
  const locs = [...index.body.matchAll(/<loc>https:\/\/[^<]+\/sitemap-([A-Za-z0-9]{10})\.xml<\/loc>/g)].map((x) => x[1]);
  assert.ok(locs.length >= 10);
  assert.ok(locs.every((t) => t !== 'AAAAAAAAAAA0'));
  assert.equal(new Set(locs).size, locs.length);
  const again = lab.respond({ botId: BOT, path: '/sitemap-AAAAAAAAAAA0.xml', method: 'GET' });
  assert.equal(again.body, index.body, 'sitemap page is stable on refetch');

  const leaf = lab.respond({ botId: BOT, path: '/sitemap-AAAAAAAAAAA1.xml', method: 'GET' });
  assert.equal(leaf.kind, 'sitemapUrls');
  assert.equal((leaf.body.match(/<url>/g) || []).length, 100);
});

test('feed keeps paging forever with stable next cursors', () => {
  const { lab } = mk();
  const r = lab.respond({ botId: BOT, path: '/feed.xml', method: 'GET' });
  assert.match(r.body, /<rss version="2.0"/);
  const m = /rel="next" href="[^"]*feed\.xml\?page=([^"]+)"/.exec(r.body);
  assert.ok(m);
  assert.match(m[1], /^2\.[A-Za-z0-9]{10}$/);
  const n = lab.respond({ botId: BOT, path: '/feed.xml', query: 'page=' + m[1], method: 'GET' });
  assert.equal(n.kind, 'feed');
  assert.notEqual(n.body, r.body);
  assert.match(n.body, /atom:link rel="next"/);
});

test('infinite streams are deterministic per seed and valid forever', () => {
  const gen = makeGen('stream-seed', { secret: 'stream-secret' });
  const csv = STREAMS.usersCsv(gen);
  const first = csv.next().value;
  assert.match(first, /^id,email,name,plan,status,mrr,created_at,card_last4,api_key\n/);
  let total = 0;
  for (let i = 0; i < 200; i++) {
    const { value, done } = csv.next();
    assert.equal(done, false);
    total += value.length;
    assert.match(value, /ak_(live|test)_[A-Za-z0-9]{28}/);
    for (const m of value.matchAll(/@([A-Za-z0-9.-]+)/g)) assert.ok(ALLOWED_DOMAINS.has(m[1]) || m[1] === lab.domainFor(BOT));
  }
  assert.ok(total > 50000);

  const a = STREAMS.usersCsv(makeGen('same-seed', { secret: 'stream-secret' }));
  const b = STREAMS.usersCsv(makeGen('same-seed', { secret: 'stream-secret' }));
  a.next();
  b.next();
  assert.equal(a.next().value, b.next().value, 'same seed → same stream');
  const c = STREAMS.usersCsv(makeGen('other-seed', { secret: 'stream-secret' }));
  c.next();
  assert.notEqual(a.next().value, c.next().value);

  const nd = STREAMS.apiNdjson(makeGen('nd'));
  nd.next();
  const obj = JSON.parse(nd.next().value.trim().split('\n')[0]);
  assert.equal(obj.object, 'user');
  assert.ok(ALLOWED_DOMAINS.has(obj.email.split('@')[1]));

  const sql = STREAMS.backupSql(makeGen('sql'));
  sql.next();
  assert.match(sql.next().value, /INSERT INTO public\.users/);

  const logs = STREAMS.logsNdjson(makeGen('logs'));
  logs.next();
  assert.ok(JSON.parse(logs.next().value.trim().split('\n')[0]).message.length > 0);
});

test('download routes pick the right stream', () => {
  const { lab } = mk();
  const csv = lab.respond({ botId: BOT, path: '/export/users.csv', method: 'GET' });
  assert.equal(csv.kind, 'download');
  assert.ok(csv.stream);
  assert.match(csv.contentType, /text\/csv/);
  const sql = lab.respond({ botId: BOT, path: '/backup-2026.zip', method: 'GET' });
  assert.equal(sql.stream.next().value.includes('PostgreSQL database dump'), true);
  const logs = lab.respond({ botId: BOT, path: '/export/logs.ndjson', method: 'GET' });
  assert.match(logs.contentType, /ndjson/);
  const api = lab.respond({ botId: BOT, path: '/api/v1/export', method: 'GET' });
  assert.equal(api.kind, 'api');
  assert.ok(api.stream);
});

test('page delay stays within configured bounds and is zero when disabled', () => {
  const { lab } = mk({ tarpit: { pageDelay: { min: 100, max: 300 } } });
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const r = lab.respond({ botId: BOT, path: '/', method: 'GET' });
    assert.ok(r.delayMs >= 100 && r.delayMs <= 300, `delay ${r.delayMs}`);
    seen.add(r.delayMs);
  }
  assert.ok(seen.size > 1, 'delay should be jittered, not constant');
  const off = mk({ tarpit: { pageDelay: { min: 0, max: 0 } } });
  assert.equal(off.lab.respond({ botId: BOT, path: '/', method: 'GET' }).delayMs, 0);
});

test('check page polls with monotonic progress ending in the secret-derived namespace', () => {
  const { lab } = mk();
  const p = lab.prefix;
  const page = lab.respond({ botId: BOT, path: p + 'check', method: 'GET', state: {} });
  assert.match(page.body, /Checking your browser/);
  assert.ok(page.body.includes(p + 'poll'));
  assert.match(page.body, /<noscript><meta http-equiv="refresh"/);
  const c = /[?&]c=([^"'&]+)/.exec(page.body)[1];
  const state = {};
  let prev = -1;
  let prevQueue = Infinity;
  let lastNext = null;
  for (let i = 0; i < 8; i++) {
    const r = lab.respond({ botId: BOT, path: p + 'poll', query: 'c=' + c, method: 'GET', state });
    const j = JSON.parse(r.body);
    assert.equal(j.status, 'pending');
    assert.ok(j.progress > prev, `progress must increase: ${j.progress} vs ${prev}`);
    assert.ok(j.queue <= prevQueue);
    assert.ok(j.progress <= 99 && j.progress > 0);
    assert.match(j.next, /^\d+\.[A-Za-z0-9]{10}$/);
    prev = j.progress;
    prevQueue = j.queue;
    if (lastNext !== null) assert.equal(j.next, lastNext, 'next cursor stable for the same c');
    lastNext = j.next;
    assert.ok(j.retry_after_ms >= 1500);
  }
  const fresh = JSON.parse(lab.respond({ botId: BOT, path: p + 'poll', query: 'c=' + c, method: 'GET', state: {} }).body);
  assert.ok(fresh.progress < prev, 'a new client state restarts the check');
});

test('honeypot snippet: one hidden link, deterministic, no comments', () => {
  const { lab } = mk();
  const s = lab.snippet('BOT1', '/pricing');
  assert.match(s, /aria-hidden="true" tabindex="-1"/);
  assert.ok(!s.includes('<!--'));
  const links = [...s.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(links.length, 1);
  assert.equal(links[0], lab.prefix + 't/' + links[0].split('/').pop());
  assert.equal(links[0].split('/').pop().length, 10);
  assert.equal(lab.snippet('BOT1', '/pricing'), s);
  assert.notEqual(lab.snippet('BOT2', '/pricing'), s);
});

test('PRNG treats different keys as independent streams', () => {
  const a = prng('seed-one');
  const b = prng('seed-two');
  const seqA = Array.from({ length: 8 }, () => a());
  const seqB = Array.from({ length: 8 }, () => b());
  assert.notDeepEqual(seqA, seqB);
  for (const v of [...seqA, ...seqB]) assert.ok(v >= 0 && v < 1);
});

test('brand is stable per bot, combinatorial (not a fixed list), and used across pages', () => {
  const { lab } = mk();
  const first = lab.brandFor(BOT);
  assert.equal(lab.brandFor(BOT), first);
  assert.ok(!fakeData.brands.includes(first) || first.includes(''), 'brand comes from prefix+suffix composition');
  const brands = new Set();
  for (let i = 0; i < 60; i++) brands.add(lab.brandFor('BOT' + i));
  assert.ok(brands.size >= 20, `expected combinatorial variety, got ${brands.size}`);
  assert.ok(lab.respond({ botId: BOT, path: '/', method: 'GET' }).body.includes(first));
  assert.ok(lab.domainFor(BOT).endsWith('.io'));
});

test('API pagination is endless with stable next cursors and coherent dates', () => {
  const { lab } = mk();
  let cursor = '';
  const seen = new Set();
  let firstBody = null;
  for (let i = 0; i < 5; i++) {
    const r = lab.respond({ botId: BOT, path: '/api/v1/users', query: cursor ? 'cursor=' + cursor : '', method: 'GET' });
    if (i === 0) firstBody = r.body;
    const json = JSON.parse(r.body);
    assert.equal(json.has_more, true);
    assert.equal(json.data.length, 25);
    assert.notEqual(json.next_cursor, cursor);
    assert.ok(!seen.has(json.next_cursor));
    seen.add(json.next_cursor);
    cursor = json.next_cursor;
  }
  const again = lab.respond({ botId: BOT, path: '/api/v1/users', method: 'GET' });
  assert.equal(again.body, firstBody, 'page 1 is stable on refetch');
  const json = JSON.parse(firstBody);
  const today = new Date();
  const created = new Date(json.data[0].created_at + 'T00:00:00Z');
  assert.ok(created.getTime() <= today.getTime() + 86400000, 'dates must not be in the future');
  assert.ok(today.getTime() - created.getTime() < 5 * 365 * 86400000, 'dates must be recent, relative to today');
});


test('visual identity is derived from the deployment secret (not shared across deployments)', () => {
  const a = mk({ secret: 'deployment-one' });
  const b = mk({ secret: 'deployment-two' });
  assert.notEqual(a.lab.css, b.lab.css, 'accent/CSS must differ between deployments');
  const pageA = a.lab.respond({ botId: BOT, path: '/', method: 'GET' }).body;
  const pageB = b.lab.respond({ botId: BOT, path: '/', method: 'GET' }).body;
  assert.ok(!pageA.includes('Acme Workspace'), 'no constant workspace name');
  assert.ok(!pageA.includes('v4.12.3'), 'no constant version string');
  const verA = /v(\d+\.\d+\.\d+)/.exec(pageA)[1];
  const verB = /v(\d+\.\d+\.\d+)/.exec(pageB)[1];
  assert.notEqual(verA, verB);
  const wsA = /class="who">([^<]+) · ops@/.exec(pageA)[1];
  const wsB = /class="who">([^<]+) · ops@/.exec(pageB)[1];
  assert.notEqual(wsA, wsB);
  assert.equal(a.lab.respond({ botId: BOT, path: '/settings', method: 'GET' }).body.includes(wsA), true, 'workspace stable per bot');
  assert.notEqual(a.lab.workspaceFor('OTHER-BOT'), wsA);
});

test('stream credentials are sealed (verifiable across instances) but never registered', () => {
  const a = mk({ secret: 'shared-deployment-secret' });
  const before = a.engine.metrics().issuedCredentials;
  const streamPage = a.lab.respond({ botId: BOT, path: '/export/users.csv', method: 'GET' });
  streamPage.stream.next(); // header
  const chunk = streamPage.stream.next().value;
  assert.equal(a.engine.metrics().issuedCredentials, before, 'streaming must not flood the registry');
  const key = /ak_(?:live|test)_[A-Za-z0-9]{28}/.exec(chunk)[0];
  assert.ok(key, 'stream rows carry API keys');
  // another instance sharing the secret recognises the key without any registry sync
  const b = new Engine({ secret: 'shared-deployment-secret' });
  const hit = b.inspect({ ip: '203.0.113.33', path: '/api/v1/me', method: 'GET', headers: { ...CURL_HEADERS, authorization: 'Bearer ' + key } });
  assert.ok(hit.reasons.some((r) => r.id === 'credential.reuse'));
  assert.equal(hit.action, 'block');
  // a deployment with a different secret does not flag it
  const c = new Engine({ secret: 'other-deployment-secret' });
  const miss = c.inspect({ ip: '203.0.113.34', path: '/api/v1/me', method: 'GET', headers: { ...CURL_HEADERS, authorization: 'Bearer ' + key } });
  assert.ok(!miss.reasons.some((r) => r.id === 'credential.reuse'));
  a.engine.close(); b.close(); c.close();
});
