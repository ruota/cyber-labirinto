// Every page looks like a real SaaS back-office: dashboards, customer tables,
// invoices, API keys, logs, exports. All of it is procedurally generated fake
// data, served with status 200 so scanners believe they found something.
import { layout, esc, table, statusTag } from './html.js';
import { fake } from './data.js';

function pager(ctx, next, more = 'Next page') {
  const totalPages = ctx.meta('total-pages').int(120, 999);
  const page = Math.max(1, Math.min(ctx.n || 1, totalPages));
  const per = 25;
  return (
    `<div class="pager"><span class="muted">Showing ${(page - 1) * per + 1}–${page * per} of ` +
    `${(totalPages * per).toLocaleString('en-US')}</span>` +
    `<a href="${esc(ctx.path)}?cursor=${next}">${esc(more)} →</a></div>`
  );
}

function dashboard(ctx) {
  const g = ctx.gen;
  const stats = [
    ['MRR', '$' + g.money(18000, 92000)],
    ['Active customers', String(g.int(180, 4200))],
    ['API requests (24h)', String(g.int(120000, 3900000))],
    ['Open invoices', String(g.int(1, 64))],
  ].map(([k, v]) => `<div class="stat"><span class="muted">${esc(k)}</span><b>${esc(v)}</b></div>`).join('');

  const rows = [];
  for (let i = 0; i < 8; i++) {
    const u = g.user();
    rows.push([
      `<a href="/admin/users/${u.id}">${esc(u.name)}</a>`, esc(u.email), esc(u.plan),
      statusTag(u.status), '$' + u.mrr, u.created,
    ]);
  }
  const activity = [];
  for (let i = 0; i < 7; i++) {
    activity.push(`<li>${esc(g.activity())} <span class="muted">· ${g.int(1, 59)} min ago</span></li>`);
  }
  const body =
    `<h1>Overview</h1><div class="flash">Welcome back. ${esc(g.tagline())}.</div>` +
    `<div class="grid">${stats}</div>` +
    `<h2>Latest customers</h2><div class="card" style="padding:0">${table(['Name', 'Email', 'Plan', 'Status', 'MRR', 'Created'], rows)}</div>` +
    `<div class="pager"><span></span><a href="/admin/users?cursor=${ctx.nextCursor()}">View all customers →</a></div>` +
    `<h2>Recent activity</h2><div class="card"><ul class="muted">${activity.join('')}</ul></div>` +
    `<div class="card"><h2 style="margin-top:0">Quick actions</h2>` +
    `<a href="/export/users.csv?cursor=${ctx.nextCursor()}">Export customers</a> · ` +
    `<a href="/export/invoices.csv?cursor=${ctx.nextCursor()}">Export invoices</a> · ` +
    `<a href="/files">Browse files</a> · <a href="/logs">Live logs</a> · ` +
    `<a href="/api/v1/users?cursor=${ctx.nextCursor()}">API: list users</a> · ` +
    `<a href="/backup-2026-01-01.sql">Download backup</a></div>`;
  return { body: layout(ctx, 'Overview', body) };
}

function users(ctx) {
  const g = ctx.gen;
  const next = ctx.nextCursor();
  const q = ctx.q.get('q') || '';
  const rows = [];
  for (let i = 0; i < 25; i++) {
    const u = g.user();
    rows.push([
      `<a href="/admin/users/${u.id}">${esc(u.name)}</a>`, esc(u.email), esc(u.plan),
      statusTag(u.status), '$' + u.mrr, u.created, `<a href="/admin/users/${u.id}">Edit</a>`,
    ]);
  }
  const body =
    `<h1>Customers</h1>` +
    `<div class="card"><form method="get" action="/admin/users">` +
    `<input name="q" placeholder="Search customers…" value="${esc(q)}"><button type="submit">Search</button>` +
    `<a href="/export/users.csv?cursor=${next}">Export CSV</a>` +
    `<a href="/api/v1/users?cursor=${next}">API</a></form></div>` +
    `<div class="card" style="padding:0">${table(['Name', 'Email', 'Plan', 'Status', 'MRR', 'Created', ''], rows)}</div>` +
    pager(ctx, next);
  return { body: layout(ctx, 'Customers', body) };
}

function userDetail(ctx) {
  const g = ctx.gen;
  const id = ctx.path.split('/').filter(Boolean).pop() || 'usr_unknown';
  const u = g.user();
  const sessions = [0, 1, 2].map(() =>
    `<tr><td>${g.ip()}</td><td>${esc(g.pick(fake.userAgents).slice(0, 48))}…</td><td>${g.stamp(2)}</td><td><span class="tag ok">active</span></td></tr>`).join('');
  const keys = [0, 1].map(() =>
    `<tr><td><code>${g.apiKey()}</code></td><td>${esc(g.app())}</td><td>${g.iso(300)}</td><td>${g.stamp(3)}</td></tr>`).join('');
  const body =
    `<h1>${esc(u.name)} <span class="muted">(${esc(id)})</span></h1>` +
    `<div class="grid"><div class="stat"><span class="muted">Plan</span><b>${esc(u.plan)}</b></div>` +
    `<div class="stat"><span class="muted">MRR</span><b>$${u.mrr}</b></div>` +
    `<div class="stat"><span class="muted">Status</span><b>${statusTag(u.status)}</b></div>` +
    `<div class="stat"><span class="muted">Country</span><b>${esc(u.country)}</b></div></div>` +
    `<div class="card"><h2 style="margin-top:0">Profile</h2><p>Email: ${esc(u.email)}<br>Created: ${u.created}<br>Last seen: ${u.seen} from ${u.ip}</p>` +
    `<form method="post" action="/admin/users/${esc(id)}"><input type="hidden" name="_csrf" value="${g.csrf()}">` +
    `<input name="email" value="${esc(u.email)}"><button type="submit">Save changes</button> ` +
    `<a href="/admin/users/${esc(id)}/impersonate?token=${ctx.tok('imp', id)}">Impersonate</a> · ` +
    `<a href="/export/users.csv?user=${esc(id)}">Export data</a></form></div>` +
    `<div class="card"><h2 style="margin-top:0">Active sessions</h2><table><thead><tr><th>IP</th><th>User agent</th><th>Last seen</th><th>Status</th></tr></thead><tbody>${sessions}</tbody></table></div>` +
    `<div class="card"><h2 style="margin-top:0">API keys</h2><table><thead><tr><th>Key</th><th>App</th><th>Created</th><th>Last used</th></tr></thead><tbody>${keys}</tbody></table>` +
    `<p class="muted"><a href="/settings">Manage API keys</a></p></div>` +
    `<a href="/admin/users?cursor=${ctx.nextCursor()}">← Back to customers</a>`;
  return { body: layout(ctx, u.name, body) };
}

function loginForm(ctx, error) {
  const g = ctx.gen;
  const body =
    `<div class="login"><div class="card"><h1>Sign in to ${esc(ctx.brand)}</h1>` +
    (error ? `<div class="err">${esc(error)}</div>` : '') +
    `<form method="post" action="/login"><input type="hidden" name="_csrf" value="${g.csrf()}">` +
    `<input type="email" name="email" placeholder="Work email" value="ops@${esc(ctx.domain)}">` +
    `<input type="password" name="password" placeholder="Password" value="">` +
    `<button type="submit">Sign in</button></form>` +
    `<p class="muted"><a href="/forgot">Forgot password?</a> · <a href="/sso">Continue with SSO</a> · <a href="/signup">Create account</a></p>` +
    `<p class="muted">Protected by ${esc(ctx.brand)} Shield.</p></div></div>`;
  return { body: layout(ctx, 'Sign in', body) };
}

function login(ctx) {
  if (ctx.method === 'POST') {
    const g = ctx.gen;
    const st = ctx.state;
    if (typeof st.loginAttempts !== 'number') st.loginAttempts = 5;
    st.loginAttempts = Math.max(0, st.loginAttempts - 1);
    const attempts = st.loginAttempts;
    const message = attempts > 0
      ? `Invalid email or password. ${attempts} attempt${attempts === 1 ? '' : 's'} remaining before the account is temporarily locked.`
      : 'Account temporarily locked after too many failed attempts. Try again in 15 minutes.';
    const events = [0, 1, 2].map(() =>
      `<li><code>${g.stamp(0)} ${g.ip()} login failed for ${esc(g.email())}</code></li>`).join('');
    const page = loginForm(ctx, message);
    return { body: page.body.replace('</main>', `<div class="card"><h2>Recent security events</h2><ul class="muted">${events}</ul></div></main>`) };
  }
  return loginForm(ctx, null);
}

function forgot(ctx) {
  const g = ctx.gen;
  const body =
    `<div class="login"><div class="card"><h1>Reset your password</h1>` +
    `<p class="muted">Enter your work email and we will send you a reset link.</p>` +
    `<form method="post" action="/forgot"><input type="hidden" name="_csrf" value="${g.csrf()}">` +
    `<input type="email" name="email" placeholder="Work email" value="ops@${esc(ctx.domain)}">` +
    `<button type="submit">Send reset link</button></form>` +
    `<p class="muted"><a href="/login">Back to sign in</a></p></div></div>`;
  return { body: layout(ctx, 'Reset password', body) };
}

function forgotSent(ctx) {
  const g = ctx.gen;
  const body =
    `<div class="login"><div class="card"><h1>Check your inbox</h1>` +
    `<div class="flash">If an account exists for that address, a reset link has been sent.</div>` +
    `<p class="muted">Didn't receive it? Check spam or <a href="/forgot">try again</a>.</p>` +
    `<p><a href="/email/preview?t=${ctx.tok('mail')}">Open email preview (staging)</a></p>` +
    `<p class="muted"><a href="/login">Back to sign in</a></p></div></div>`;
  return { body: layout(ctx, 'Check your inbox', body) };
}

function emailPreview(ctx) {
  const g = ctx.gen;
  const link = `/reset?token=${ctx.tok()}&email=${encodeURIComponent(g.email())}`;
  const body =
    `<div class="login"><div class="card"><h2 style="margin-top:0">Password reset request</h2>` +
    `<p class="muted">From: no-reply@${esc(ctx.domain)}<br>To: ops@${esc(ctx.domain)}<br>Subject: Reset your password</p>` +
    `<p>Hello,</p><p>We received a request to reset your password. Click the button below within 30 minutes.</p>` +
    `<p><a href="${link}"><button type="button">Reset password</button></a></p>` +
    `<p class="muted">Or copy this link: <code>https://app.${esc(ctx.domain)}${esc(link)}</code></p>` +
    `<p class="muted">If you did not request this, you can ignore this email.</p></div></div>`;
  return { body: layout(ctx, 'Email preview', body) };
}

function settings(ctx) {
  const g = ctx.gen;
  const rows = [0, 1, 2].map(() => {
    const key = g.apiKey();
    return `<tr><td><code>${key}</code></td><td>${esc(g.app())}</td><td>${g.iso(200)}</td><td>${g.stamp(2)}</td><td><form method="post" action="/settings/keys/rotate"><input type="hidden" name="key" value="${key}"><button type="submit">Rotate</button></form></td></tr>`;
  }).join('');
  const body =
    `<h1>Settings</h1>` +
    `<div class="card"><h2 style="margin-top:0">Workspace</h2>` +
    `<form method="post" action="/settings"><input type="hidden" name="_csrf" value="${g.csrf()}">` +
    `<p><label>Workspace name</label><br><input name="name" value="Acme Workspace"></p>` +
    `<p><label>Support email</label><br><input name="email" value="${esc(g.email())}"></p>` +
    `<p><label>Webhook URL</label><br><input name="webhook" value="https://hooks.${esc(ctx.domain)}/${g.str('abcdef0123456789', 12)}"></p>` +
    `<button type="submit">Save settings</button></form></div>` +
    `<div class="card"><h2 style="margin-top:0">API keys</h2>` +
    `<table><thead><tr><th>Key</th><th>App</th><th>Created</th><th>Last used</th><th></th></tr></thead><tbody>${rows}</tbody></table>` +
    `<p class="muted">Keys are shown once. <a href="/api/v1/keys">View via API</a> · <a href="/api-docs">API documentation</a></p></div>`;
  return { body: layout(ctx, 'Settings', body) };
}

function billing(ctx) {
  const g = ctx.gen;
  const rows = [];
  for (let i = 0; i < 15; i++) {
    const v = g.invoice();
    rows.push([
      `<a href="/export/invoices.csv?invoice=${v.id}">${v.id}</a>`, v.date, '$' + v.amount,
      statusTag(v.status), `Visa •••• ${v.last4}`,
    ]);
  }
  const body =
    `<h1>Billing</h1>` +
    `<div class="grid"><div class="stat"><span class="muted">Current plan</span><b>${esc(g.pick(fake.plans))}</b></div>` +
    `<div class="stat"><span class="muted">Next invoice</span><b>$${g.money(49, 499)}</b></div>` +
    `<div class="stat"><span class="muted">Payment method</span><b>Visa •••• 4242</b></div>` +
    `<div class="stat"><span class="muted">Billing email</span><b style="font-size:13px">${esc(g.email())}</b></div></div>` +
    `<div class="card"><h2 style="margin-top:0">Invoices</h2>` +
    `${table(['Invoice', 'Date', 'Amount', 'Status', 'Card'], rows)}` +
    `<div class="pager"><a href="/export/invoices.csv?cursor=${ctx.nextCursor()}">Download all (CSV)</a>` +
    `<a href="/billing?cursor=${ctx.nextCursor()}">Next page →</a></div></div>` +
    `<div class="card"><h2 style="margin-top:0">Update payment method</h2>` +
    `<form method="post" action="/billing"><input type="hidden" name="_csrf" value="${g.csrf()}">` +
    `<input name="card" value="4242 4242 4242 4242" placeholder="Card number">` +
    `<input name="exp" value="04/29" placeholder="MM/YY"><button type="submit">Update card</button></form></div>`;
  return { body: layout(ctx, 'Billing', body) };
}

function files(ctx) {
  const g = ctx.gen;
  const dir = ctx.q.get('dir') || '';
  const dirs = fake.dirs.map((d) => `<a href="/files?dir=${encodeURIComponent(d)}&cursor=${ctx.nextCursor()}">📁 ${esc(d)}</a>`).join(' &nbsp; ');
  const rows = [];
  for (let i = 0; i < 18; i++) {
    const f = g.file();
    rows.push([`<a href="/export/${encodeURIComponent(f.name)}?cursor=${ctx.nextCursor()}">${esc(f.name)}</a>`, f.size, f.modified, `<a href="/export/${encodeURIComponent(f.name)}?download=1">Download</a>`]);
  }
  const body =
    `<h1>Files${dir ? ' / ' + esc(dir) : ''}</h1>` +
    `<div class="card"><span class="muted">Folders:</span><br>${dirs}</div>` +
    `<div class="card" style="padding:0">${table(['Name', 'Size', 'Modified', ''], rows)}</div>` +
    `<div class="pager"><span class="muted">${g.int(120, 9000)} files · ${g.money(1, 90)} GB used</span>` +
    `<a href="/files?cursor=${ctx.nextCursor()}">Next page →</a></div>`;
  return { body: layout(ctx, 'Files', body) };
}

function logs(ctx) {
  const g = ctx.gen;
  const next = ctx.nextCursor();
  const lines = [];
  for (let i = 0; i < 40; i++) lines.push(esc(g.logLine()));
  const body =
    `<h1>Live logs</h1>` +
    `<div class="card"><form method="get" action="/logs"><input name="q" placeholder="Filter logs…" value="${esc(ctx.q.get('q') || '')}"><button type="submit">Filter</button><a href="/export/logs.ndjson?cursor=${next}">Download NDJSON</a></form></div>` +
    `<div class="card"><pre>${lines.join('\n')}</pre></div>` +
    `<div class="pager"><span class="muted">Auto-refresh every 3s · streaming</span><a href="/logs?cursor=${next}">Refresh now</a></div>`;
  return { body: layout(ctx, 'Live logs', body, { refreshSec: 3 }) };
}

function search(ctx) {
  const g = ctx.gen;
  const q = ctx.q.get('q') || '';
  const next = ctx.nextCursor();
  const results = [];
  for (let i = 0; i < 15; i++) {
    const slug = g.str('abcdefghijklmnopqrstuvwxyz0123456789', 10);
    const page = g.page();
    results.push(
      `<div style="margin-bottom:14px"><a href="${page}?ref=${slug}"><b>${esc(q ? q + ' — ' : '')}${esc(g.tagline())}</b></a><br>` +
      `<span class="muted" style="color:#1f7a3f">https://app.${esc(ctx.domain)}${page}?ref=${slug}</span><br>` +
      `${esc(g.tagline())}. ${esc(g.tagline())}. <a href="${page}?cursor=${next}">Read more</a></div>`
    );
  }
  const body =
    `<h1>Search</h1>` +
    `<div class="card"><form method="get" action="/search"><input name="q" placeholder="Search…" value="${esc(q)}"><button type="submit">Search</button></form></div>` +
    `<div class="card"><p class="muted">About ${g.int(1000, 90000).toLocaleString('en-US')} results (${g.money(0.01, 0.9)} seconds)</p>${results.join('')}</div>` +
    pager(ctx, next);
  return { body: layout(ctx, 'Search', body) };
}

function processing(ctx) {
  const g = ctx.gen;
  const next = ctx.nextCursor();
  const job = 'job_' + ctx.tok('job', ctx.n, ctx.method);
  const body =
    `<h1>Processing request</h1>` +
    `<div class="card"><p>Your request has been queued as <code>${job}</code>.</p>` +
    `<p class="muted">Status: <b>running</b> · queue position ${g.int(1, 40)} · estimated time ${g.int(2, 30)} minutes</p>` +
    `<p class="muted"><a href="/logs?cursor=${next}">View processing log</a> · <a href="/api/v1/jobs/${job}">Check job status via API</a></p></div>`;
  return { body: layout(ctx, 'Processing', body, { refreshSec: 2 }) };
}

function api(ctx) {
  const g = ctx.gen;
  const p = ctx.path.toLowerCase();
  if (p.includes('/export')) return { stream: 'apiNdjson', contentType: 'application/x-ndjson' };
  if (p.includes('/auth') || p.includes('/login') || p.includes('/token')) {
    return { json: { access_token: g.jwt(), token_type: 'Bearer', expires_in: 3600, refresh_token: g.refreshToken(), api_key: g.apiKey() } };
  }
  if (p.includes('/me')) {
    const u = g.user();
    return { json: { object: 'user', id: u.id, name: u.name, email: u.email, workspace: ctx.brand, plan: u.plan, role: 'owner', api_key: g.apiKey() } };
  }
  if (p.includes('/jobs/')) {
    const id = p.split('/jobs/')[1] || 'job_unknown';
    const st = ctx.state;
    st.jobProgress = Math.min(95, (st.jobProgress || 0) + g.int(4, 12));
    return { json: { id, object: 'job', status: st.jobProgress >= 95 ? 'finalizing' : 'running', progress: st.jobProgress, eta_seconds: Math.max(3, 90 - st.jobProgress) } };
  }
  if (p.includes('/keys')) {
    const data = [0, 1, 2].map(() => ({ id: 'key_' + g.str('abcdefghijklmnopqrstuvwxyz0123456789', 10), object: 'api_key', name: g.app(), key: g.apiKey(), created_at: g.iso(240), last_used_at: g.stamp(1) }));
    return { json: { object: 'list', data, has_more: false } };
  }
  if (p.includes('/health')) return { json: { status: 'ok', version: '4.12.3', region: g.region(), uptime_s: g.int(100000, 9000000) } };
  if (p.includes('wp-json')) {
    const data = [];
    for (let i = 0; i < 10; i++) data.push({ id: g.int(1, 500), name: g.name(), slug: g.str('abcdefghijklmnopqrstuvwxyz', 8), link: `https://app.${ctx.domain}/author/${g.str('abcdefghijklmnopqrstuvwxyz', 6)}` });
    return { json: data };
  }
  if (p.includes('/search')) {
    const data = [];
    for (let i = 0; i < 25; i++) { const u = g.user(); data.push({ ...u, score: Number(g.money(0.1, 1)) }); }
    return { json: { object: 'list', query: ctx.q.get('q') || '', data, has_more: true, next_cursor: ctx.nextCursor() } };
  }
  if (ctx.method === 'POST') {
    return { status: 202, json: { ok: true, id: 'job_' + g.str('abcdefghijklmnopqrstuvwxyz0123456789', 12), status: 'queued', message: 'Request accepted for processing', next: '/api/v1/jobs/job_' + g.str('abcdefghijklmnopqrstuvwxyz0123456789', 12) } };
  }
  const data = [];
  for (let i = 0; i < 25; i++) {
    const u = g.user();
    data.push({ id: u.id, object: 'user', name: u.name, email: u.email, plan: u.plan, status: u.status, role: u.role, mrr: Number(u.mrr), country: u.country, created_at: u.created, last_seen_at: u.seen });
  }
  return { json: { object: 'list', url: '/api/v1/users', data, has_more: true, next_cursor: ctx.nextCursor() } };
}

function envFile(ctx) {
  const g = ctx.gen;
  const body = [
    `APP_NAME=${ctx.brand}`,
    'APP_ENV=production',
    'APP_DEBUG=false',
    `APP_URL=https://app.${ctx.domain}`,
    'APP_KEY=base64:' + g.str('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', 44),
    'DB_CONNECTION=pgsql',
    'DB_HOST=10.0.3.14',
    'DB_PORT=5432',
    'DB_DATABASE=app_production',
    'DB_USERNAME=app',
    'DB_PASSWORD=' + g.dbPassword(),
    'REDIS_HOST=10.0.3.21',
    'REDIS_PASSWORD=' + g.dbPassword(),
    'AWS_ACCESS_KEY_ID=' + g.awsAccessKey(),
    'AWS_SECRET_ACCESS_KEY=' + g.awsSecret(),
    'AWS_DEFAULT_REGION=eu-west-1',
    'AWS_BUCKET=acme-prod-backups',
    'STRIPE_KEY=' + g.stripeKey(),
    'STRIPE_WEBHOOK_SECRET=' + g.webhookSecret(),
    `MAIL_HOST=smtp.${ctx.domain}`,
    `MAIL_USERNAME=ops@${ctx.domain}`,
    'MAIL_PASSWORD=' + g.smtpPassword(),
    'JWT_SECRET=' + g.jwtSecret(),
    'SENTRY_DSN=https://' + g.str('0123456789abcdef', 32) + '@o' + g.int(1000, 99999) + '.ingest.sentry.io/42',
    '',
  ].join('\n');
  return { body, contentType: 'text/plain; charset=utf-8' };
}

function gitConfig(ctx) {
  const g = ctx.gen;
  const body = [
    '[core]',
    '\trepositoryformatversion = 0',
    '\tfilemode = true',
    '\tbare = false',
    '\tlogallrefupdates = true',
    '[remote "origin"]',
    `\turl = https://deploy:${g.stripeKey()}@git.${ctx.domain}/acme/${ctx.brand.toLowerCase()}.git`,
    '\tfetch = +refs/heads/*:refs/remotes/origin/*',
    '[branch "main"]',
    '\tremote = origin',
    '\tmerge = refs/heads/main',
    '[user]',
    `\temail = ci@${ctx.domain}`,
    '\tname = CI Deploy',
    '',
  ].join('\n');
  return { body, contentType: 'text/plain; charset=utf-8' };
}

function wpLogin(ctx) {
  const g = ctx.gen;
  const body =
    `<div class="login"><div class="card"><h1>WordPress &rsaquo; Log In</h1>` +
    `<form name="loginform" id="loginform" action="/wp-login.php" method="post">` +
    `<p><label>Username or Email Address</label><br><input type="text" name="log" id="user_login" value="admin"></p>` +
    `<p><label>Password</label><br><input type="password" name="pwd" id="user_pass" value=""></p>` +
    `<input type="hidden" name="wp-submit" value="Log In">` +
    `<p><button type="submit">Log In</button></p></form>` +
    `<p class="muted"><a href="/wp-login.php?action=lostpassword">Lost your password?</a> · <a href="/wp-json/wp/v2/users">Users API</a></p>` +
    `</div><p class="muted" style="text-align:center">Powered by WordPress</p></div>`;
  return { body: layout(ctx, 'Log In', body) };
}

function xmlrpc(ctx) {
  const methods = ['system.listMethods', 'system.multicall', 'wp.getUsersBlogs', 'wp.getUsers', 'wp.uploadFile', 'wp.getPosts', 'wp.newPost', 'metaWeblog.getRecentPosts', 'demo.sayHello'];
  const body = `<?xml version="1.0" encoding="UTF-8"?><methodResponse><params><param><value><array><data>` +
    methods.map((m) => `<value><string>${m}</string></value>`).join('') +
    `</data></array></value></param></params></methodResponse>`;
  return { body, contentType: 'text/xml; charset=utf-8' };
}

function robots(ctx) {
  const g = ctx.gen;
  const host = 'app.' + ctx.domain;
  const body = [
    'User-agent: *',
    'Disallow: /admin/',
    'Disallow: /backup/',
    'Disallow: /internal/',
    'Disallow: /api/v1/export',
    'Disallow: /files/private/',
    'Crawl-delay: 0',
    '',
    `Sitemap: https://${host}/sitemap-${ctx.tok('sm', 'root')}.xml`,
    '',
  ].join('\n');
  return { body, contentType: 'text/plain; charset=utf-8' };
}


function sitemapIndex(ctx) {
  const g = ctx.gen;
  const host = 'app.' + ctx.domain;
  const entries = [];
  for (let i = 0; i < 10; i++) {
    entries.push(`<sitemap><loc>https://${host}/sitemap-${ctx.tok('leaf', ctx.path, i)}.xml</loc><lastmod>${g.iso(20)}</lastmod></sitemap>`);
  }
  entries.push(`<sitemap><loc>https://${host}/sitemap-${ctx.tok('sm', ctx.path)}.xml</loc><lastmod>${g.iso(1)}</lastmod></sitemap>`);
  const body = `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.join('')}</sitemapindex>`;
  return { body, contentType: 'application/xml; charset=utf-8' };
}

function sitemapUrls(ctx) {
  const g = ctx.gen;
  const host = 'app.' + ctx.domain;
  const urls = [];
  for (let i = 0; i < 100; i++) {
    const base = i < fake.sitePages.length ? fake.sitePages[i] : `/products/${g.str('abcdefghijklmnopqrstuvwxyz-', 8)}-${g.str('abcdefghijklmnopqrstuvwxyz0123456789', 6)}`;
    urls.push(`<url><loc>https://${host}${base}?ref=${ctx.tok('u', ctx.path, i)}</loc><lastmod>${g.iso(90)}</lastmod><changefreq>daily</changefreq><priority>0.${g.int(1, 9)}</priority></url>`);
  }
  const body = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`;
  return { body, contentType: 'application/xml; charset=utf-8' };
}

function feed(ctx) {
  const g = ctx.gen;
  const next = ctx.nextCursor('feed');
  const host = 'app.' + ctx.domain;
  const items = [];
  for (let i = 0; i < 25; i++) {
    const slug = g.str('abcdefghijklmnopqrstuvwxyz-', 14);
    items.push(
      `<item><title>${esc(g.tagline())}</title><link>https://${host}/blog/${slug}</link>` +
      `<guid isPermaLink="false">${g.uuid()}</guid><pubDate>${new Date(Date.UTC(2026, 0, 1) - g.int(0, 60) * 86400000).toUTCString()}</pubDate>` +
      `<description>${esc(g.tagline())}.</description></item>`
    );
  }
  const body =
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>` +
    `<title>${esc(ctx.brand)} Blog</title><link>https://${host}/blog</link><description>${esc(g.tagline())}</description>` +
    `<atom:link rel="next" href="https://${host}/feed.xml?page=${next}"/>` +
    items.join('') + `</channel></rss>`;
  return { body, contentType: 'application/rss+xml; charset=utf-8' };
}

function check(ctx) {
  const g = ctx.gen;
  const tok = ctx.nextCursor();
  const ray = Array.from({ length: 16 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
  const dbrand = esc(ctx.brand);
  const body =
    `<div class="login"><div class="card"><h1>Checking your browser</h1>` +
    `<p class="muted">${dbrand} is verifying your connection before granting access.</p>` +
    `<p id="st">Verifying browser… <span id="pc">${g.int(3, 18)}%</span></p>` +
    `<p class="muted">Ray ID: ${ray} · Performance &amp; security by ${dbrand} Shield</p>` +
    `<noscript><meta http-equiv="refresh" content="2;url=${ctx.prefix}check?c=${tok}"></noscript>` +
    `<script>(function(){var p=document.getElementById('pc'),t=${JSON.stringify(tok)};` +
    `function go(){fetch('${ctx.prefix}poll?c='+encodeURIComponent(t),{cache:'no-store'})` +
    `.then(function(r){return r.json()})` +
    `.then(function(j){p.textContent=j.progress+'%';t=j.next;setTimeout(go,${g.int(1800, 3200)})})` +
    `.catch(function(){setTimeout(go,4000)})}setTimeout(go,${g.int(1200, 2200)})})();</script>` +
    `</div></div>`;
  return { body: layout(ctx, 'Just a moment', body) };
}

function poll(ctx) {
  const g = ctx.gen;
  const c = ctx.q.get('c') || 'root';
  const st = ctx.state;
  st.pollCount = (st.pollCount || 0) + 1;
  const progress = Math.min(99, 7 + st.pollCount * g.int(5, 9));
  const queue = Math.max(0, 412 - st.pollCount * g.int(9, 16));
  return { json: { status: 'pending', progress, queue, next: ctx.nextCursor('poll'), retry_after_ms: g.int(1500, 3000) } };
}

function statusPage(ctx) {
  const g = ctx.gen;
  const services = ['API', 'Dashboard', 'Webhooks', 'Exports', 'Authentication', 'Billing'].map((s) =>
    `<tr><td>${esc(s)}</td><td><span class="tag ok">operational</span></td><td class="muted">${g.money(99.8, 99.99)}% uptime</td></tr>`).join('');
  const body = `<h1>System status</h1><div class="flash">All systems operational</div>` +
    `<div class="card">${table(['Service', 'Status', '30-day uptime'], [])}<table><tbody>${services}</tbody></table></div>` +
    `<p class="muted">Last incident: ${g.iso(120)} · <a href="/logs">View logs</a></p>`;
  return { body: layout(ctx, 'Status', body) };
}

function notFound(ctx) {
  const g = ctx.gen;
  const links = fake.sitePages.slice(0, 10).map((p) => `<a href="${p}">${esc(p)}</a>`).join(' · ');
  const body =
    `<h1>404 — Page not found</h1><div class="card"><p>We couldn't find <code>${esc(ctx.path)}</code>.</p>` +
    `<form method="get" action="/search"><input name="q" placeholder="Search…"><button type="submit">Search</button></form>` +
    `<p class="muted">Popular pages: ${links}</p></div>`;
  return { status: 404, body: layout(ctx, 'Not found', body) };
}

function download(ctx) {
  const p = ctx.path.toLowerCase();
  if (p.includes('invoice')) return { stream: 'invoicesCsv', contentType: 'text/csv; charset=utf-8' };
  if (p.includes('log')) return { stream: 'logsNdjson', contentType: 'application/x-ndjson' };
  if (p.includes('/api/')) return { stream: 'apiNdjson', contentType: 'application/x-ndjson' };
  if (/\.(sql|zip|tar\.gz|tgz|bak)$/.test(p)) return { stream: 'backupSql', contentType: 'application/octet-stream' };
  return { stream: 'usersCsv', contentType: 'text/csv; charset=utf-8' };
}

export const PAGES = {
  dashboard, users, userDetail, login, forgot, forgotSent, emailPreview, settings,
  billing, files, logs, search, processing, api, env: envFile, gitConfig, wpLogin,
  xmlrpc, robots, sitemapIndex, sitemapUrls, feed, check, poll, statusPage,
  notFound, download,
};

