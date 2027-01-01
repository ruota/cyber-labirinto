// Real-runtime smoke tests: the Web Fetch adapter is executed inside Bun and
// Deno (and Node's Request/Response in test/fetch-adapter.test.js). Skipped
// when the runtime binary is not installed.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
const PY_BOT = { 'user-agent': 'python-requests/2.31.0', accept: '*/*' };

function available(cmd) {
  try {
    const r = spawnSync(cmd, ['--version'], { stdio: 'ignore', timeout: 5000 });
    return r.status === 0;
  } catch {
    return false;
  }
}

function request(port, path, headers) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    r.end();
  });
}

function startRuntime(bin, args, file) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...args, file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`${bin} did not become ready; stdout=${out} stderr=${err}`));
    }, 15000);
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.on('data', (d) => {
      out += d;
      const m = /\{"port":(\d+)\}/.exec(out);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        const stop = () => new Promise((r) => {
          if (child.exitCode !== null) return r();
          child.once('close', () => r());
          child.kill('SIGTERM');
          setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } r(); }, 2000).unref();
        });
        cleanup.push(stop);
        resolve({ port: Number(m[1]), stop, stderr: () => err });
      }
    });
    child.on('close', (code) => {
      if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`${bin} exited ${code} before ready; stdout=${out} stderr=${err}`)); }
    });
  });
}

async function runSmoke(t, bin, args, file) {
  if (!available(bin)) { t.skip(`${bin} not installed`); return; }
  const rt = await startRuntime(bin, args, file);

  const human = await request(rt.port, '/pricing', HUMAN_HEADERS);
  assert.equal(human.status, 200);
  assert.match(human.body, /REAL RUNTIME/);
  assert.match(human.body, /\/_[A-Za-z0-9]{5}\/t\/[A-Za-z0-9]{10}/);
  assert.equal(Number(human.headers['content-length']), Buffer.byteLength(human.body));

  const statuses = [];
  let fake = null;
  for (let i = 0; i < 8; i++) {
    const r = await request(rt.port, '/admin/users', CURL);
    statuses.push(r.status);
    if (r.status === 200 && !r.body.includes('REAL RUNTIME') && /Customers/.test(r.body)) fake = r.body;
    if (r.status === 429) break;
  }
  assert.equal(statuses[0], 200, 'first request is only monitored');
  assert.ok(fake, 'expected fake Customers page from the labyrinth');
  assert.ok(statuses.includes(429), `expected 429, got ${statuses}`);

  const bot2a = await request(rt.port, '/export/users.csv', PY_BOT);
  assert.equal(bot2a.status, 200);
  assert.match(bot2a.body, /REAL RUNTIME/);
  const bot2b = await request(rt.port, '/export/users.csv', PY_BOT);
  assert.equal(bot2b.status, 200);
  assert.match(bot2b.headers['content-type'], /text\/csv/);
  assert.ok(bot2b.body.length > 50 && bot2b.body.length <= 600, `stream length ${bot2b.body.length}`);
  assert.match(bot2b.body, /^id,email,name/);
  assert.match(bot2b.body, /ak_(live|test)_[A-Za-z0-9]{28}/);

  await rt.stop();
}

const root = fileURLToPath(new URL('.', import.meta.url));

test('Bun runtime: fetch adapter traps bots and serves humans', async (t) => {
  await runSmoke(t, process.env.BUN_BIN || 'bun', ['run'], `${root}../test-fixtures/bun-server.ts`);
});

test('Deno runtime: fetch adapter traps bots and serves humans', async (t) => {
  await runSmoke(t, process.env.DENO_BIN || 'deno', ['run', '--allow-net', '--quiet'], `${root}../test-fixtures/deno-server.ts`);
});
