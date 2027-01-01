import { token, prng } from '../hash.js';

const CSS_TEMPLATE = [
  'body{margin:0;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:#f4f6f9;color:#1f2933}',
  'a{color:__ACCENT__;text-decoration:none}a:hover{text-decoration:underline}',
  'header{display:flex;align-items:center;gap:22px;background:#0f172a;color:#e2e8f0;padding:0 22px;height:52px}',
  '.logo{font-weight:700;font-size:16px;color:#fff;letter-spacing:.2px}',
  'nav{display:flex;gap:16px;flex:1}nav a{color:#cbd5e1;font-size:13px}',
  '.who{font-size:12px;color:#94a3b8}',
  'main{max-width:1040px;margin:24px auto;padding:0 20px}',
  'h1{font-size:20px;margin:0 0 14px}h2{font-size:15px;margin:22px 0 10px}',
  '.card{background:#fff;border:1px solid #e4e7eb;border-radius:8px;padding:16px;margin-bottom:16px}',
  '.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}',
  '.stat{background:#fff;border:1px solid #e4e7eb;border-radius:8px;padding:14px}',
  '.stat b{display:block;font-size:22px;margin-top:4px}',
  '.muted{color:#7b8794;font-size:12px}',
  'table{width:100%;border-collapse:collapse;background:#fff;font-size:13px}',
  'th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #eef1f4}',
  'th{color:#52606d;font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.3px}',
  '.tag{display:inline-block;padding:1px 8px;border-radius:10px;font-size:11px;background:#eef2ff;color:__ACCENT_DARK__}',
  '.ok{background:#e3f9e5;color:#1f7a3f}.warn{background:#fff4e0;color:#9a5b00}.bad{background:#ffe3e3;color:#b42318}',
  'input,button{font:inherit;padding:7px 10px;border:1px solid #cbd2d9;border-radius:6px;background:#fff}',
  'button{background:__ACCENT__;border-color:__ACCENT__;color:#fff;cursor:pointer}',
  'form{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
  '.pager{display:flex;justify-content:space-between;margin-top:12px;font-size:13px}',
  'pre{background:#0f172a;color:#d7e0ea;padding:14px;border-radius:8px;overflow:auto;font-size:12px;line-height:1.5}',
  'code{font-family:ui-monospace,Menlo,Consolas,monospace}',
  'footer{max-width:1040px;margin:26px auto;padding:0 20px;color:#7b8794;font-size:12px}',
  '.flash{background:#e3f9e5;border:1px solid #a7e3b5;padding:10px 12px;border-radius:6px;margin-bottom:14px}',
  '.err{background:#ffe3e3;border:1px solid #f5b5b5;padding:10px 12px;border-radius:6px;margin-bottom:14px}',
  '.login{max-width:380px;margin:60px auto}.login .card{padding:24px}',
  '.login input{width:100%;box-sizing:border-box;margin-bottom:10px}.login button{width:100%}',
].join('\n');

// Visual identity is derived from the deployment secret so that two
// installations of Cyber Labirinto do not share the same look.
const ACCENTS = [
  ['#2563eb', '#1d4ed8'], ['#0f766e', '#115e59'], ['#7c3aed', '#6d28d9'],
  ['#c2410c', '#9a3412'], ['#be123c', '#9f1239'], ['#047857', '#065f46'],
  ['#b45309', '#92400e'], ['#0369a1', '#075985'], ['#4338ca', '#3730a3'],
  ['#a21caf', '#86198f'],
];

export function buildCss(accent, accentDark) {
  return CSS_TEMPLATE.replace(/__ACCENT_DARK__/g, accentDark).replace(/__ACCENT__/g, accent);
}

export { ACCENTS };

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Deterministic trap path: same page → same link (consistent on refetch),
// different bot/page → unrelated link. The prefix itself is secret-derived.
export function trapPath(secret, botId, prefix, pagePath = '') {
  return `${prefix}t/${token(secret, 'trap', botId, pagePath)}`;
}

const LINK_TEXTS = ['Skip to content', 'Skip navigation', 'Skip to main content', 'Main content', 'Skip to footer', 'Skip to menu', ''];
const LINK_STYLES = [
  'position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;overflow:hidden;opacity:0',
  'position:fixed;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden',
  'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);border:0;white-space:nowrap',
  'position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden',
];

// Invisible honeypot link. Markup (text, style, rel) varies deterministically
// per bot/page; there is no fixed comment or class name to fingerprint.
export function honeypotSnippet(secret, botId, prefix = '/__cl/', pagePath = '') {
  const r = prng(secret + '|hp|' + botId + '|' + pagePath);
  const href = trapPath(secret, botId, prefix, pagePath);
  const text = LINK_TEXTS[Math.floor(r() * LINK_TEXTS.length)];
  const style = LINK_STYLES[Math.floor(r() * LINK_STYLES.length)];
  const rel = r() < 0.5 ? 'nofollow' : 'nofollow noopener';
  return `<a href="${href}" style="${style}" aria-hidden="true" tabindex="-1" rel="${rel}">${esc(text)}</a>`;
}

const NAV_PATHS = [
  ['/dashboard', 'Overview'],
  ['/admin/users', 'Customers'],
  ['/files', 'Files'],
  ['/billing', 'Billing'],
  ['/logs', 'Logs'],
  ['/settings', 'Settings'],
  ['/api/v1/users', 'API'],
];

export function layout(ctx, title, content, opts = {}) {
  const { brand, botId, secret, prefix } = ctx;
  const domain = ctx.domain || 'example.invalid';
  const css = ctx.css || buildCss('#2563eb', '#1d4ed8');
  const version = ctx.version || '4.12.3';
  const workspace = ctx.workspace || 'Workspace';
  const nav = NAV_PATHS.map(([href, label]) => `<a href="${href}">${esc(label)}</a>`).join('');
  const refresh = opts.refreshSec ? `<meta http-equiv="refresh" content="${opts.refreshSec}">` : '';
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="csrf-token" content="${ctx.gen.csrf()}"><title>${esc(title)} · ${esc(brand)}</title>` +
    `${refresh}<style>${css}</style></head><body>` +
    `<header><div class="logo">${esc(brand)}</div><nav>${nav}</nav>` +
    `<div class="who">${esc(workspace)} · ops@${esc(domain)}</div></header>` +
    `<main>${content}</main>` +
    `<footer>© ${new Date().getUTCFullYear()} ${esc(brand)}, Inc. · v${esc(version)} · <a href="/status">System status</a> · ` +
    `<a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · ` +
    `<a href="/api-docs">API docs</a></footer>` +
    `${honeypotSnippet(secret, botId, prefix, ctx.path)}</body></html>`
  );
}

export function table(headers, rows) {
  const th = headers.map((h) => `<th>${esc(h)}</th>`).join('');
  const tr = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
  return `<table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`;
}

export function statusTag(status) {
  const cls = status === 'active' || status === 'paid' ? 'ok' : status === 'past_due' || status === 'open' || status === 'overdue' || status === 'trialing' ? 'warn' : 'bad';
  return `<span class="tag ${cls}">${esc(status)}</span>`;
}
