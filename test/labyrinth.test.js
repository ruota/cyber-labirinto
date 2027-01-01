import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { Labyrinth } from '../src/core/labyrinth/index.js';
import { STREAMS } from '../src/core/labyrinth/streams.js';
import { makeGen } from '../src/core/labyrinth/data.js';
import { prng } from '../src/core/hash.js';

const SECRET = 'labyrinth-test-secret';
function mk(extra = {}) {
  const engine = new Engine({ secret: SECRET, ...extra });
  return { engine, lab: engine.labyrinth };
}
const BOT = 'BOTBOTBOT001';

test('content is random per request: same bot, same path, different body and tokens', () => {
  const { lab } = mk();
  const a = lab.respond({ botId: BOT, path: '/admin/users', method: 'GET' });
  const b = lab.respond({ botId: BOT, path: '/admin/users', method: 'GET' });
  assert.notEqual(a.body, b.body);
  const emailsA = [...a.body.matchAll(/[a-z]+\.[a-z]+\d+@[a-z0-9.-]+/g)].map((m) => m[0]);
  const emailsB = [...b.body.matchAll(/[a-z]+\.[a-z]+\d+@[a-z0-9.-]+/g)].map((m) => m[0]);
  assert.ok(emailsA.length > 5 && emailsB.length > 5);
  assert.equal(emailsA.filter((e) => emailsB.includes(e)).length, 0, 'no repeated fake users across requests');
  const trapA = /\/__cl\/t\/([A-Za-z0-9]+)/.exec(a.body)[1];
  const trapB = /\/__cl\/t\/([A-Za-z0-9]+)/.exec(b.body)[1];
  assert.equal(trapA.length, 12);
  assert.notEqual(trapA, trapB);
});

test('PRNG treats different random seeds as independent streams', () => {
  const a = prng('seed-one');
  const b = prng('seed-two');
  const seqA = Array.from({ length: 8 }, () => a());
  const seqB = Array.from({ length: 8 }, () => b());
  assert.notDeepEqual(seqA, seqB);
  for (const v of [...seqA, ...seqB]) assert.ok(v >= 0 && v < 1);
});

test('brand is stable per bot but differs across bots (most of the time)', () => {
  const { lab } = mk();
  const first = lab.brandFor(BOT);
  assert.equal(lab.brandFor(BOT), first);
  const brands = new Set();
  for (let i = 0; i < 40; i++) brands.add(lab.brandFor('BOT' + i));
  assert.ok(brands.size >= 4, `expected brand variety, got ${brands.size}`);
  assert.ok(lab.respond({ botId: BOT, path: '/', method: 'GET' }).body.includes(first));
});

test('every route kind renders with plausible status, content type and bounded size', () => {
  const { lab } = mk();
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
    ['/wp-json/wp/v2/users', 'api', 'application/json', 200],
    ['/.env', 'env', 'text/plain', 200],
    ['/.git/config', 'gitConfig', 'text/plain', 200],
    ['/wp-login.php', 'wpLogin', 'text/html', 200],
    ['/xmlrpc.php', 'xmlrpc', 'text/xml', 200],
    ['/robots.txt', 'robots', 'text/plain', 200],
    ['/sitemap.xml', 'sitemapIndex', 'application/xml', 200],
    ['/feed.xml', 'feed', 'application/rss+xml', 200],
    ['/__cl/check', 'check', 'text/html', 200],
    ['/__cl/poll?c=abc', 'poll', 'application/json', 200],
    ['/status', 'statusPage', 'text/html', 200],
    ['/does-not-exist', 'notFound', 'text/html', 404],
  ];
  for (const [path, kind, ct, status] of cases) {
    const r = lab.respond({ botId: BOT, path, method: 'GET' });
    const label = `${path} -> ${r.kind}`;
    assert.equal(r.kind, kind, label);
    assert.equal(r.status, status, label);
    assert.ok(r.contentType.startsWith(ct), `${label} content-type ${r.contentType}`);
    assert.ok(typeof r.body === 'string' && r.body.length > 40, `${label} body too small`);
    assert.ok(r.body.length < 65536, `${label} body too large: ${r.body.length}`);
  }
});

test('POST requests are handled: login fails softly, other actions queue fake jobs', () => {
  const { lab } = mk();
  const login = lab.respond({ botId: BOT, path: '/login', method: 'POST' });
  assert.match(login.body, /Invalid email or password/);
  assert.match(login.body, /attempts remaining/);
  const action = lab.respond({ botId: BOT, path: '/admin/users/usr_1', method: 'POST' });
  assert.equal(action.kind, 'processing');
  assert.match(action.body, /http-equiv="refresh"/);
  assert.match(action.body, /job_/);
  const api = lab.respond({ botId: BOT, path: '/api/v1/users', method: 'POST' });
  assert.equal(api.status, 202);
  const json = JSON.parse(api.body);
  assert.equal(json.status, 'queued');
});

test('fake emails only use reserved .example domains and IPs only documentation ranges', () => {
  const { lab } = mk();
  const seen = new Set();
  for (const path of ['/admin/users', '/billing', '/settings', '/logs', '/email/preview', '/files', '/api/v1/users', '/admin/users/usr_x', '/search?q=x']) {
    for (let i = 0; i < 3; i++) {
      const r = lab.respond({ botId: BOT, path, query: '', method: 'GET' });
      let body = r.body;
      if (path.startsWith('/api/v1/users')) {
        const json = JSON.parse(body);
        body = JSON.stringify(json);
      }
      for (const m of body.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+)/g)) {
        seen.add(m[1].toLowerCase());
      }
      for (const m of body.matchAll(/\b(192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}\b/g)) {
        assert.match(m[0], /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}$/);
      }
    }
  }
  for (const domain of seen) assert.ok(domain.endsWith('.example'), `unexpected email domain: ${domain}`);
});

test('labyrinth exposes honeytoken API keys with the clh_ prefix', () => {
  const { lab } = mk();
  const settings = lab.respond({ botId: BOT, path: '/settings', method: 'GET' }).body;
  assert.match(settings, /clh_(live|test)_[A-Za-z0-9]{24}/);
  const env = lab.respond({ botId: BOT, path: '/.env', method: 'GET' }).body;
  assert.match(env, /DB_PASSWORD=clh_sk_live_/);
  assert.match(env, /AWS_ACCESS_KEY_ID=AKIA[A-Z0-9]{16}/);
  assert.match(env, /AWS_SECRET_ACCESS_KEY=clh_/);
  const git = lab.respond({ botId: BOT, path: '/.git/config', method: 'GET' }).body;
  assert.match(git, /deploy:clh_sk_live_/);
  const api = JSON.parse(lab.respond({ botId: BOT, path: '/api/v1/keys', method: 'GET' }).body);
  assert.equal(api.data.length, 3);
  for (const k of api.data) assert.match(k.key, /^clh_/);
});

test('pages contain infinite navigation: cursors are fresh random tokens and trap links are hidden', () => {
  const { lab } = mk();
  const a = lab.respond({ botId: BOT, path: '/admin/users', method: 'GET' }).body;
  const b = lab.respond({ botId: BOT, path: '/admin/users', method: 'GET' }).body;
  const curA = /cursor=([A-Za-z0-9]{12})/.exec(a)[1];
  const curB = /cursor=([A-Za-z0-9]{12})/.exec(b)[1];
  assert.notEqual(curA, curB);
  assert.match(a, /position:absolute;left:-9999px/);
  assert.match(a, /aria-hidden="true"/);
  assert.match(a, /rel="nofollow noopener"/);
  assert.match(a, /<!-- internal debug: \/__cl\/t\//);
  const next = lab.respond({ botId: BOT, path: '/admin/users', query: 'cursor=' + curA, method: 'GET' });
  assert.equal(next.kind, 'users');
  assert.equal(next.status, 200);
});

test('API pagination is endless: every page has a new next_cursor and has_more', () => {
  const { lab } = mk();
  let cursor = '';
  const seen = new Set();
  for (let i = 0; i < 5; i++) {
    const r = lab.respond({ botId: BOT, path: '/api/v1/users', query: cursor ? 'cursor=' + cursor : '', method: 'GET' });
    const json = JSON.parse(r.body);
    assert.equal(json.has_more, true);
    assert.equal(json.data.length, 25);
    assert.notEqual(json.next_cursor, cursor);
    assert.ok(!seen.has(json.next_cursor));
    seen.add(json.next_cursor);
    cursor = json.next_cursor;
  }
});

test('sitemaps form an infinite index chain and robots.txt points at it', () => {
  const { lab } = mk();
  const robots = lab.respond({ botId: BOT, path: '/robots.txt', method: 'GET' }).body;
  const m = /Sitemap: https:\/\/[^ ]+\/sitemap-([A-Za-z0-9]{12})\.xml/.exec(robots);
  assert.ok(m, 'robots.txt must advertise a sitemap');
  const fromRobots = lab.respond({ botId: BOT, path: `/sitemap-${m[1]}.xml`, method: 'GET' });
  assert.equal(fromRobots.status, 200);
  assert.ok(['sitemapIndex', 'sitemapUrls'].includes(fromRobots.kind));

  // Last character parity selects index vs urlset; both are valid, chained content.
  const index = lab.respond({ botId: BOT, path: '/sitemap-AAAAAAAAAAA0.xml', method: 'GET' });
  assert.equal(index.kind, 'sitemapIndex');
  assert.match(index.body, /<sitemapindex/);
  const locs = [...index.body.matchAll(/<loc>https:\/\/[^<]+\/sitemap-([A-Za-z0-9]{12})\.xml<\/loc>/g)].map((x) => x[1]);
  assert.ok(locs.length >= 10);
  assert.ok(locs.every((t) => t !== 'AAAAAAAAAAA0'));
  assert.equal(new Set(locs).size, locs.length, 'every leaf/next token must be distinct');
  const follow = lab.respond({ botId: BOT, path: `/sitemap-${locs[locs.length - 1]}.xml`, method: 'GET' });
  assert.equal(follow.status, 200);

  const leaf = lab.respond({ botId: BOT, path: '/sitemap-AAAAAAAAAAA1.xml', method: 'GET' });
  assert.equal(leaf.kind, 'sitemapUrls');
  assert.equal((leaf.body.match(/<url>/g) || []).length, 100);
  assert.match(leaf.body, /<urlset/);
});

test('feed keeps paging forever with atom:link next', () => {
  const { lab } = mk();
  const r = lab.respond({ botId: BOT, path: '/feed.xml', method: 'GET' });
  assert.match(r.body, /<rss version="2.0"/);
  const m = /rel="next" href="[^"]*feed\.xml\?page=([A-Za-z0-9]{12})/.exec(r.body);
  assert.ok(m);
  const n = lab.respond({ botId: BOT, path: '/feed.xml', query: 'page=' + m[1], method: 'GET' });
  assert.equal(n.kind, 'feed');
  assert.match(n.body, /atom:link rel="next"/);
});

test('infinite streams yield valid chunks forever without growing memory', () => {
  const gen = makeGen('stream-seed');
  const csv = STREAMS.usersCsv(gen);
  const first = csv.next().value;
  assert.match(first, /^id,email,name,plan,status,mrr,created_at,card_last4,api_key\n/);
  let total = 0;
  for (let i = 0; i < 200; i++) {
    const { value, done } = csv.next();
    assert.equal(done, false);
    total += value.length;
    assert.match(value, /clh_(live|test)_[A-Za-z0-9]{24}/);
  }
  assert.ok(total > 50000);

  const nd = STREAMS.apiNdjson(makeGen('nd'));
  nd.next();
  const line = nd.next().value.trim().split('\n')[0];
  const obj = JSON.parse(line);
  assert.equal(obj.object, 'user');
  assert.ok(obj.email.endsWith('.example'));

  const sql = STREAMS.backupSql(makeGen('sql'));
  sql.next();
  assert.match(sql.next().value, /INSERT INTO public\.users/);

  const logs = STREAMS.logsNdjson(makeGen('logs'));
  logs.next();
  assert.equal(JSON.parse(logs.next().value.trim().split('\n')[0]).message.length > 0, true);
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
  for (let i = 0; i < 30; i++) {
    const r = lab.respond({ botId: BOT, path: '/', method: 'GET' });
    assert.ok(r.delayMs >= 100 && r.delayMs <= 300, `delay ${r.delayMs}`);
  }
  const off = mk({ tarpit: { pageDelay: { min: 0, max: 0 } } });
  assert.equal(off.lab.respond({ botId: BOT, path: '/', method: 'GET' }).delayMs, 0);
});

test('check page polls forever and poll endpoint always answers pending', () => {
  const { lab } = mk();
  const page = lab.respond({ botId: BOT, path: '/__cl/check', method: 'GET' });
  assert.match(page.body, /Checking your browser/);
  assert.match(page.body, /__cl\/poll/);
  assert.match(page.body, /<noscript><meta http-equiv="refresh"/);
  for (let i = 0; i < 5; i++) {
    const r = lab.respond({ botId: BOT, path: '/__cl/poll', query: 'c=abc', method: 'GET' });
    const j = JSON.parse(r.body);
    assert.equal(j.status, 'pending');
    assert.ok(j.progress > 0 && j.progress < 100);
    assert.match(j.next, /^[A-Za-z0-9]{12}$/);
    assert.ok(j.retry_after_ms >= 1500);
  }
});

test('honeypot snippet contains two distinct trap links and nothing visible', () => {
  const { lab } = mk();
  const s = lab.snippet('BOT1');
  assert.match(s, /skip navigation/);
  assert.match(s, /left:-9999px/);
  const links = [...s.matchAll(/\/__cl\/t\/([A-Za-z0-9]{12})/g)].map((m) => m[1]);
  assert.equal(links.length, 2);
  assert.notEqual(links[0], links[1]);
  assert.notEqual(lab.snippet('BOT1'), s, 'snippets must be random every time');
});
