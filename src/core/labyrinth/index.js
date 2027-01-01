// Labyrinth router. Every page is generated from a PRNG keyed by
// (secret, botId, path, cursor): unpredictable without the secret, stable when
// the same URL is refetched, coherent across pagination (cursor embeds the
// page number). Trap links and cursors are deterministic per bot/page and the
// trap namespace is derived from the deployment secret.
import { token, cursorPage } from '../hash.js';
import { makeGen } from './data.js';
import { honeypotSnippet, trapPath, buildCss, ACCENTS } from './html.js';
import { prng } from '../hash.js';
import { PAGES } from './pages.js';
import { STREAMS } from './streams.js';

function classify(ctx) {
  const p = ctx.path.toLowerCase();
  const trapBase = ctx.prefix.toLowerCase();
  if (p.startsWith(trapBase)) {
    return { kind: p.startsWith(trapBase + 'poll') ? 'poll' : 'check' };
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
  // Any other write looks like a form action: queue a fake job and keep polling.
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

function isSitemapIndex(ctx) {
  const c = ctx.path.charCodeAt(Math.max(0, ctx.path.length - 5));
  return c % 2 === 0;
}

export class Labyrinth {
  constructor(cfg, hooks = {}) {
    this.cfg = cfg;
    this.secret = cfg.secret;
    this.prefix = cfg.trapPrefix;
    this.onSecret = typeof hooks.onSecret === 'function' ? hooks.onSecret : null;
    // Per-deployment look: accent colour and version string come from the secret.
    const vr = prng(this.secret + '|variant');
    const pair = ACCENTS[Math.floor(vr() * ACCENTS.length)];
    this.css = buildCss(pair[0], pair[1]);
    this.version = `${Math.floor(vr() * 8) + 2}.${Math.floor(vr() * 20)}.${Math.floor(vr() * 40)}`;
  }

  workspaceFor(botId) {
    if (this.cfg.labyrinth && this.cfg.labyrinth.workspace) return this.cfg.labyrinth.workspace;
    return makeGen(this.secret + '|ws|' + botId).brand() + ' HQ';
  }

  brandFor(botId) {
    if (this.cfg.labyrinth && this.cfg.labyrinth.brand) return this.cfg.labyrinth.brand;
    return makeGen(this.secret + '|brand|' + botId).brand();
  }

  domainFor(botId) {
    const b = this.brandFor(botId).toLowerCase().replace(/[^a-z0-9]/g, '');
    return `${b}.io`;
  }

  snippet(botId, pagePath = '') {
    return honeypotSnippet(this.secret, botId, this.prefix, pagePath);
  }

  trapLink(botId, pagePath = '') {
    return trapPath(this.secret, botId, this.prefix, pagePath);
  }

  respond({ botId, path = '/', query = '', method = 'GET', state = null }) {
    let url;
    try {
      url = new URL(path + (query ? '?' + query : ''), 'http://labirinto.invalid');
    } catch {
      url = new URL('http://labirinto.invalid/');
    }
    const p = url.pathname;
    const q = url.searchParams;
    const rawCursor = q.get('cursor') || q.get('page') || q.get('c') || '';
    const n = cursorPage(rawCursor);
    const cursorKey = rawCursor || 'root';
    const seed = `${this.secret}|${botId}|${p}|${cursorKey}`;
    const gen = makeGen(seed, { onSecret: this.onSecret, secret: this.secret });
    const brand = this.brandFor(botId);
    const domain = this.domainFor(botId);
    const secret = this.secret;
    const prefix = this.prefix;
    const metaCache = {};
    const ctx = {
      botId,
      brand,
      domain,
      workspace: this.workspaceFor(botId),
      css: this.css,
      version: this.version,
      secret,
      prefix,
      path: p,
      query: url.search,
      method: String(method || 'GET').toUpperCase(),
      q,
      gen,
      n,
      state: state && typeof state === 'object' ? state : {},
      tok: (...parts) => token(secret, botId, ...parts),
      cursorFor: (page, kind = '') => `${page}.${token(secret, botId, 'cursor', kind, page)}`,
      nextCursor: (kind = '') => `${n + 1}.${token(secret, botId, 'cursor', kind, n + 1)}`,
      trap: () => trapPath(secret, botId, prefix, p),
      meta: (name) => {
        if (!metaCache[name]) metaCache[name] = makeGen(`${secret}|${botId}|meta|${name}`);
        return metaCache[name];
      },
      onSecret: this.onSecret,
    };
    const route = classify(ctx);
    const renderer = PAGES[route.kind] || PAGES.notFound;
    const out = renderer(ctx, route);
    const delayMs = this.delay();

    if (out.stream) {
      const factory = STREAMS[out.stream] || STREAMS.usersCsv;
      // Streams are generated with a fresh generator that does NOT register
      // secrets: one 2 MB export would otherwise flood the honeytoken cache.
      // The values are still sealed, so reuse is detected statelessly.
      const streamGen = makeGen(seed, { secret: this.secret });
      return {
        kind: route.kind,
        status: 200,
        contentType: out.contentType || 'application/octet-stream',
        stream: factory(streamGen, ctx),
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

  // Real servers do not answer in constant time: uniform jitter, not seeded.
  delay() {
    const { min, max } = this.cfg.tarpit.pageDelay || { min: 0, max: 0 };
    if (!max || max <= 0) return 0;
    const lo = Math.max(0, Math.min(min, max));
    return Math.floor(lo + Math.random() * (max - lo + 1));
  }
}
