// Labyrinth router: turns any request from a tarpitted client into plausible
// fake content with infinite links, or into an infinite slow stream.
import { token, prng, randomSeed, randomId } from '../hash.js';
import { makeGen } from './data.js';
import { honeypotSnippet, trapPath } from './html.js';
import { PAGES, isSitemapIndex } from './pages.js';
import { STREAMS } from './streams.js';

function classify(ctx) {
  const p = ctx.path.toLowerCase();
  if (p.startsWith('/__cl/')) {
    return { kind: p.startsWith('/__cl/poll') ? 'poll' : 'check' };
  }
  if (p === '/robots.txt') return { kind: 'robots' };
  if (p.includes('sitemap')) return { kind: isSitemapIndex(ctx) ? 'sitemapIndex' : 'sitemapUrls' };
  if (p.includes('/.env') || p.endsWith('.env')) return { kind: 'env' };
  if (p.includes('/.git')) return { kind: 'gitConfig' };
  if (p.includes('xmlrpc.php')) return { kind: 'xmlrpc' };
  if (p.includes('wp-login') || p.includes('wp-admin')) return { kind: 'wpLogin' };
  if (p.startsWith('/feed') || p.endsWith('.rss') || p.endsWith('/rss') || p.endsWith('.atom')) return { kind: 'feed' };
  if (p.includes('/api/') || p.includes('wp-json') || p.endsWith('.json') || p.includes('/graphql')) return { kind: 'api' };
  if (p.includes('/export') || p.includes('/download') || /\.(csv|sql|ndjson|zip|tar\.gz|tgz|bak)$/.test(p)) return { kind: 'download' };
  if (p.includes('/search')) return { kind: 'search' };
  if (p.includes('/email') || p.includes('/inbox') || p.includes('/preview')) return { kind: 'emailPreview' };
  if (p.includes('/login') || p.includes('/signin') || p.includes('/auth') || p.includes('/sso')) return { kind: 'login' };
  if (p.includes('/forgot') || p.includes('/reset') || p.includes('/password')) {
    return { kind: ctx.method === 'POST' ? 'forgotSent' : 'forgot' };
  }
  // Any other POST looks like a form action: queue a fake job and keep the bot polling.
  if (ctx.method === 'POST' || ctx.method === 'PUT' || ctx.method === 'PATCH' || ctx.method === 'DELETE') return { kind: 'processing' };
  if (p.includes('/billing') || p.includes('/invoice') || p.includes('/subscription')) return { kind: 'billing' };
  if (p.includes('/settings') || p.includes('/account') || p.includes('/profile') || p.includes('/keys') || p.includes('/webhooks')) return { kind: 'settings' };
  if (p.includes('/files') || p.includes('/drive') || p.includes('/documents') || p.includes('/media')) return { kind: 'files' };
  if (p.includes('/logs') || p.includes('/audit') || p.includes('/events')) return { kind: 'logs' };
  if (/^\/admin\/users\/[^/]+/.test(p)) return { kind: 'userDetail' };
  if (p.includes('/admin') || p.includes('/users') || p.includes('/dashboard') || p.includes('/customers') || p === '/') {
    return { kind: p.includes('/users') ? 'users' : 'dashboard' };
  }
  if (p.includes('/status')) return { kind: 'statusPage' };
  return { kind: 'notFound' };
}

export class Labyrinth {
  constructor(cfg) {
    this.cfg = cfg;
    this.secret = cfg.secret;
    this.prefix = cfg.trapPrefix || '/__cl/';
  }

  brandFor(botId) {
    if (this.cfg.labyrinth && this.cfg.labyrinth.brand) return this.cfg.labyrinth.brand;
    return makeGen(this.secret + '|brand|' + botId).brand();
  }

  snippet(botId) {
    return honeypotSnippet(this.secret, botId, this.prefix);
  }

  trapLink(botId, n = 1) {
    return trapPath(this.secret, botId, this.prefix, n);
  }

  respond({ botId, path = '/', query = '', method = 'GET' }) {
    let url;
    try {
      url = new URL(path + (query ? '?' + query : ''), 'http://labirinto.invalid');
    } catch {
      url = new URL('http://labirinto.invalid/');
    }
    const p = url.pathname;
    const q = url.searchParams;
    // Every request gets fresh CSPRNG entropy: page data, cursors and trap
    // links are unpredictable and never repeat. Nothing is stored.
    const seed = randomSeed();
    const gen = makeGen(seed);
    const secret = this.secret;
    const prefix = this.prefix;
    const ctx = {
      botId,
      brand: this.brandFor(botId),
      secret,
      prefix,
      path: p,
      query: url.search,
      method: String(method || 'GET').toUpperCase(),
      q,
      gen,
      tok: () => randomId(12),
      nextCursor: () => randomId(12),
      trap: () => trapPath(secret, botId, prefix),
    };
    const route = classify(ctx);
    const renderer = PAGES[route.kind] || PAGES.notFound;
    const out = renderer(ctx, route);
    const delayMs = this.delay(seed);

    if (out.stream) {
      const factory = STREAMS[out.stream] || STREAMS.usersCsv;
      return {
        kind: route.kind,
        status: 200,
        contentType: out.contentType || 'application/octet-stream',
        stream: factory(gen, ctx),
        delayMs: 0,
      };
    }
    if (out.json !== undefined) {
      return {
        kind: route.kind,
        status: out.status || 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(out.json),
        delayMs,
      };
    }
    return {
      kind: route.kind,
      status: out.status || 200,
      contentType: out.contentType || 'text/html; charset=utf-8',
      body: out.body,
      delayMs,
    };
  }

  delay(seed) {
    const { min, max } = this.cfg.tarpit.pageDelay || { min: 0, max: 0 };
    if (!max || max <= 0) return 0;
    const r = prng(seed + '|delay');
    return Math.min(max, Math.max(min, Math.floor(min + r() * (max - min))));
  }
}
