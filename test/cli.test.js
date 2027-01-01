import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const cleanup = [];
after(async () => { for (const fn of cleanup) { try { await fn(); } catch { /* ignore */ } } });

const HUMAN_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'it-IT,it;q=0.9',
  'accept-encoding': 'identity',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  cookie: 'session=abc',
};
const CURL = { 'user-agent': 'curl/8.5.0', accept: '*/*' };

function request(port, path, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path, method, headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

function runCli(args, { timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

function startCli(args, pattern, { timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`CLI did not print ${pattern}; stdout=${out} stderr=${err}`));
    }, timeoutMs);
    const finish = (port) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stop = () => new Promise((r) => {
        if (child.exitCode !== null) return r();
        child.once('close', () => r());
        child.kill('SIGTERM');
        setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } r(); }, 2000).unref();
      });
      cleanup.push(stop);
      resolve({ child, port, stop, stdout: () => out, stderr: () => err });
    };
    const onData = (d) => {
      out += d;
      const m = pattern.exec(out);
      if (m) finish(Number(m[1]));
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`CLI exited ${code} before ready; stdout=${out} stderr=${err}`)); }
    });
  });
}

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    cleanup.push(() => new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); }));
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

test('cli: version, help and argument errors', async () => {
  const v = await runCli(['version']);
  assert.equal(v.code, 0);
  assert.match(v.out, /cyber-labirinto 0\.1\.0/);

  const h = await runCli(['help']);
  assert.equal(h.code, 0);
  assert.match(h.out, /demo/);
  assert.match(h.out, /proxy/);
  assert.match(h.out, /bench/);

  const unknown = await runCli(['wat']);
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /unknown command/);

  const missing = await runCli(['proxy']);
  assert.equal(missing.code, 1);
  assert.match(missing.err, /--upstream is required/);
});

test('cli proxy: starts from flags, exposes health, traps curl and blocks it', async () => {
  const upstream = await listen((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><html><body><h1>UPSTREAM REAL</h1></body></html>');
  });
  const cli = await startCli(
    ['proxy', '--port', '0', '--upstream', `http://127.0.0.1:${upstream.port}`, '--preset', 'balanced'],
    /listening on http:\/\/127\.0\.0\.1:(\d+)/
  );
  for (let i = 0; i < 40 && !/preset=balanced/.test(cli.stdout()); i++) await new Promise((r) => setTimeout(r, 25));
  assert.match(cli.stdout(), /preset=balanced/);

  const health = await request(cli.port, '/__labirinto/health', { headers: CURL });
  assert.equal(health.status, 200);
  assert.equal(JSON.parse(health.body).status, 'ok');

  const human = await request(cli.port, '/pricing', { headers: HUMAN_HEADERS });
  assert.equal(human.status, 200);
  assert.match(human.body, /UPSTREAM REAL/);
  assert.match(human.body, /\/_[A-Za-z0-9]{5}\/t\//);

  const statuses = [];
  let fake = null;
  for (let i = 0; i < 8; i++) {
    const r = await request(cli.port, '/admin/users', { headers: CURL });
    statuses.push(r.status);
    if (r.status === 200 && !r.body.includes('UPSTREAM REAL')) fake = r.body;
    if (r.status === 429) break;
  }
  assert.equal(statuses[0], 200);
  assert.ok(fake && /Customers/.test(fake), 'expected fake Customers page');
  assert.ok(statuses.includes(429));

  await cli.stop();
  assert.equal(cli.child.exitCode, 0, 'SIGTERM should shut the proxy down cleanly');
});

test('cli demo: serves the real fake-SaaS demo, traps bots, exposes stats and real login', async () => {
  const cli = await startCli(['demo', '--port', '0'], /fake SaaS at http:\/\/127\.0\.0\.1:(\d+)/);

  const home = await request(cli.port, '/', { headers: HUMAN_HEADERS });
  assert.equal(home.status, 200);
  assert.match(home.body, /Acme Analytics/);

  const loginPage = await request(cli.port, '/login', { headers: HUMAN_HEADERS });
  assert.equal(loginPage.status, 200);
  assert.match(loginPage.body, /Sign in/);

  const badLogin = await request(cli.port, '/login', { method: 'POST', headers: { ...HUMAN_HEADERS, 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=x%40acme.example&password=nope' });
  assert.equal(badLogin.status, 401);

  const goodLogin = await request(cli.port, '/login', { method: 'POST', headers: { ...HUMAN_HEADERS, 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=demo%40acme.example&password=labirinto' });
  assert.equal(goodLogin.status, 302);
  assert.equal(goodLogin.headers.location, '/app');
  assert.match(goodLogin.headers['set-cookie'][0], /cl_demo=ok/);
  const app = await request(cli.port, '/app', { headers: { ...HUMAN_HEADERS, cookie: 'cl_demo=ok' } });
  assert.equal(app.status, 200);
  assert.match(app.body, /Welcome back, Demo/);

  const real = await request(cli.port, '/api/data', { headers: CURL });
  assert.equal(real.status, 200);
  assert.match(real.body, /"real":true/);
  const fake = await request(cli.port, '/api/data', { headers: CURL });
  assert.equal(fake.status, 200);
  assert.match(fake.body, /"next_cursor"/);
  assert.ok(!fake.body.includes('"real":true'));
  const blocked = await request(cli.port, '/api/data', { headers: CURL });
  assert.equal(blocked.status, 200);
  const last = await request(cli.port, '/api/data', { headers: CURL });
  assert.equal(last.status, 429);

  const stats = await request(cli.port, '/__labirinto/stats', { headers: HUMAN_HEADERS });
  assert.equal(stats.status, 200);
  const json = JSON.parse(stats.body);
  assert.ok(json.metrics.tarpit >= 1);
  assert.ok(json.metrics.block >= 1);
  assert.ok(json.recent.length >= 1);

  await cli.stop();
});
