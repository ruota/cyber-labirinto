// Runnable demo: a tiny fake SaaS ("Acme Analytics") protected by Cyber Labirinto.
// Open it in a browser: everything works. Hammer it with curl/python: you end up
// in an infinite maze of fake customers, invoices and API keys.
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const PAGE = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1f2933}
header{display:flex;gap:18px;align-items:center;border-bottom:1px solid #e4e7eb;padding-bottom:12px;margin-bottom:24px}
b{font-size:17px}a{color:#2563eb;margin-right:12px}input,button{font:inherit;padding:7px 10px;border:1px solid #cbd2d9;border-radius:6px}
button{background:#2563eb;color:#fff;border-color:#2563eb}code{background:#eef1f4;padding:1px 5px;border-radius:4px}</style></head>
<body><header><b>Acme Analytics</b><a href="/">Home</a><a href="/pricing">Pricing</a><a href="/app">Dashboard</a><a href="/login">Login</a><a href="/api/data">API</a></header>${body}</body></html>`;

const HOME = PAGE('Acme Analytics', `<h1>Analytics for humans, a maze for bots</h1>
<p>This is a real demo SaaS. Real pages, real login, real JSON API.</p>
<p>Bots that ignore the rules get trapped in an infinite labyrinth of fake data.</p>
<p><a href="/login">Sign in</a> · <a href="/api/data">Try the API</a></p>`);

const LOGIN = PAGE('Login', `<h1>Sign in</h1><form method="post" action="/login">
<input name="email" placeholder="email" value="demo@acme.example"> <input name="password" type="password" placeholder="password" value="labirinto">
<button>Sign in</button></form><p style="color:#7b8794">Demo credentials: <code>demo@acme.example</code> / <code>labirinto</code></p>`);

const APP = PAGE('Dashboard', `<h1>Welcome back, Demo</h1><p>Monthly revenue: <b>€48,120</b> · Customers: <b>1,284</b> · Requests: <b>8.4M</b></p><p>This is the real dashboard.</p>`);

export function startDemo({ port = 8099, strict = false } = {}) {
  return import(pathToFileURL(join(root, 'src/adapters/node.js')).href).then(({ createLabirinto }) => {
    const events = [];
    const lab = createLabirinto({
      preset: strict ? 'strict' : 'balanced',
      trustProxy: false,
      onEvent: (ev) => {
        events.push(ev);
        const color = ev.event === 'block' ? '\x1b[31m' : ev.event === 'tarpit' ? '\x1b[35m' : '\x1b[33m';
        console.log(`${color}[${ev.event}]\x1b[0m score=${ev.score} ${ev.method} ${ev.path} ${ev.reasons.map((r) => r.id).join(',')}`);
      },
    });
    const middleware = lab.middleware();

    const app = (req, res) => {
      const url = new URL(req.url, 'http://x');
      const cookies = req.headers.cookie || '';
      const authed = cookies.includes('cl_demo=ok');
      if (req.method === 'GET' && url.pathname === '/') return send(res, 200, HOME);
      if (req.method === 'GET' && url.pathname === '/pricing') return send(res, 200, PAGE('Pricing', '<h1>Pricing</h1><p>Starter €19 · Growth €99 · Enterprise: talk to us.</p>'));
      if (req.method === 'GET' && url.pathname === '/login') return send(res, 200, LOGIN);
      if (req.method === 'POST' && url.pathname === '/login') {
        let body = '';
        req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
        req.on('end', () => {
          const u = new URLSearchParams(body);
          if (u.get('email') === 'demo@acme.example' && u.get('password') === 'labirinto') {
            res.writeHead(302, { Location: '/app', 'Set-Cookie': 'cl_demo=ok; Path=/; HttpOnly; SameSite=Lax' });
            res.end();
          } else {
            send(res, 401, PAGE('Login', '<h1>Wrong credentials</h1><p><a href="/login">Try again</a></p>'));
          }
        });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/app') {
        if (!authed) { res.writeHead(302, { Location: '/login' }); res.end(); return; }
        return send(res, 200, APP);
      }
      if (req.method === 'GET' && url.pathname === '/api/data') {
        return send(res, 200, JSON.stringify({ object: 'list', real: true, data: [{ id: 'real_1', name: 'Real customer', mrr: 199 }] }), 'application/json; charset=utf-8');
      }
      if (req.method === 'GET' && url.pathname === '/__labirinto/stats') {
        return send(res, 200, JSON.stringify({ metrics: lab.metrics(), tarpit: lab.pool.stats(), recent: events.slice(-20) }, null, 2), 'application/json; charset=utf-8');
      }
      send(res, 404, PAGE('Not found', '<h1>404</h1>'));
    };

    function send(res, status, body, type = 'text/html; charset=utf-8') {
      res.statusCode = status;
      res.setHeader('Content-Type', type);
      res.setHeader('Content-Length', Buffer.byteLength(body));
      res.end(body);
    }

    const server = http.createServer((req, res) => {
      middleware(req, res, () => app(req, res));
    });

    return new Promise((resolve) => {
      server.listen(port, '127.0.0.1', () => {
        const addr = server.address();
        console.log(`\n  Cyber Labirinto demo — fake SaaS at http://127.0.0.1:${addr.port}`);
        console.log(`  preset=${strict ? 'strict' : 'balanced'} · login: demo@acme.example / labirinto`);
        console.log(`\n  Human:  open in a browser, everything works.`);
        console.log(`  Bot:    for i in $(seq 1 12); do curl -s -o /dev/null -w "%{http_code} " http://127.0.0.1:${addr.port}/api/data; done; echo`);
        console.log(`          curl -s http://127.0.0.1:${addr.port}/api/data | head -c 300`);
        console.log(`  Stats:  curl -s http://127.0.0.1:${addr.port}/__labirinto/stats\n`);
        resolve({
          server,
          lab,
          port: addr.port,
          close: () => new Promise((r) => { lab.close().finally(() => server.close(() => r())); }),
        });
      });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startDemo({ port: Number(process.argv[2]) || 8099, strict: process.argv.includes('--strict') });
}
