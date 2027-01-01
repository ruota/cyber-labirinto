// Verifies the Dockerfile contract without a Docker daemon: the exact set of
// files copied into the image is enough to run the proxy CLI, which starts,
// serves /__labirinto/health, passes humans through and traps bots.
// (CI additionally runs a real `docker build` + container smoke test.)
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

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

function request(port, path, headers) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    r.end();
  });
}

test('Dockerfile copies are sufficient: proxy runs from an image-like directory', async (t) => {
  const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');
  const copies = [...dockerfile.matchAll(/^COPY\s+(.+)$/gm)].map((m) => m[1].trim().split(/\s+/));
  assert.ok(copies.length >= 4, 'expected COPY instructions');
  const copiesSrc = copies.flatMap((parts) => parts.slice(0, -1)).filter((p) => !p.startsWith('--'));
  for (const required of ['package.json', 'index.js', 'src', 'rules']) {
    assert.ok(copiesSrc.includes(required), `Dockerfile must copy ${required}`);
  }
  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /ENTRYPOINT|CMD/);
  assert.match(dockerfile, /\$\{PORT\}/);
  assert.match(dockerfile, /\$\{UPSTREAM\}/);

  const dir = mkdtempSync(join(tmpdir(), 'cl-image-'));
  for (const rel of copiesSrc) cpSync(join(ROOT, rel), join(dir, rel), { recursive: true });

  const upstream = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><html><body><h1>REAL FROM IMAGE TEST</h1></body></html>');
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));

  const child = spawn(process.execPath, ['src/cli.js', 'proxy', '--host', '127.0.0.1', '--port', '0', '--upstream', `http://127.0.0.1:${upstream.address().port}`, '--preset', 'balanced'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => {
    if (child.exitCode === null) { child.kill('SIGKILL'); }
    await new Promise((r) => { upstream.close(() => r()); upstream.closeAllConnections?.(); });
    rmSync(dir, { recursive: true, force: true });
  });

  const port = await new Promise((resolve, reject) => {
    let out = '';
    let err = '';
    const timer = setTimeout(() => reject(new Error(`proxy did not start: ${out} ${err}`)), 10000);
    child.stdout.on('data', (d) => {
      out += d;
      const m = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => { clearTimeout(timer); reject(new Error(`proxy exited ${code}: ${out} ${err}`)); });
  });

  const health = await request(port, '/__labirinto/health', CURL);
  assert.equal(health.status, 200);
  assert.equal(JSON.parse(health.body).status, 'ok');

  const human = await request(port, '/', HUMAN_HEADERS);
  assert.equal(human.status, 200);
  assert.match(human.body, /REAL FROM IMAGE TEST/);
  assert.match(human.body, /\/_[A-Za-z0-9]{5}\/t\//);

  const statuses = [];
  for (let i = 0; i < 8; i++) {
    const r = await request(port, '/admin/users', CURL);
    statuses.push(r.status);
    if (r.status === 429) break;
  }
  assert.ok(statuses.includes(429), `expected 429, got ${statuses}`);

  child.kill('SIGTERM');
  await new Promise((r) => child.once('close', r));
  assert.equal(child.exitCode, 0);
});
