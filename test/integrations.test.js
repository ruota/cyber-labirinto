import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createLabirinto } from '../src/adapters/node.js';
import { createFastifyLabirinto } from '../src/adapters/fastify.js';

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
const FAST = { tarpit: { pageDelay: { min: 0, max: 0 } } };
const REAL = '<!doctype html><html><body><h1>REAL APP</h1></body></html>';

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

test('Express: middleware protects routes, humans work, bots get the maze', async (t) => {
  let express;
  try { express = (await import('express')).default; } catch { t.skip('express not installed'); return; }
  const lab = createLabirinto({ secret: 'express-test', ...FAST });
  const app = express();
  app.use(lab.middleware());
  app.get('/pricing', (req, res) => res.type('html').send(REAL));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  t.after(async () => { lab.close(); await new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }); });

  const human = await request(port, '/pricing', HUMAN_HEADERS);
  assert.equal(human.status, 200);
  assert.match(human.body, /REAL APP/);
  assert.match(human.body, /\/_[A-Za-z0-9]{5}\/t\/[A-Za-z0-9]{10}/);

  const results = [];
  for (let i = 0; i < 8; i++) {
    const r = await request(port, '/pricing', CURL);
    results.push(r);
    if (r.status === 429) break;
  }
  assert.match(results[0].body, /REAL APP/, 'first request only monitored');
  const fake = results.find((r) => !r.body.includes('REAL APP') && /\/_[A-Za-z0-9]{5}\/t\//.test(r.body));
  assert.ok(fake, 'expected a labyrinth page');
  assert.ok(results.some((r) => r.status === 429));
});

test('Fastify: plugin hooks onRequest and hijacks tarpitted requests', async (t) => {
  let Fastify;
  try { Fastify = (await import('fastify')).default; } catch { t.skip('fastify not installed'); return; }
  const { lab, plugin } = createFastifyLabirinto({ secret: 'fastify-test', ...FAST });
  const app = Fastify({ logger: false });
  await app.register(plugin);
  app.get('/pricing', async (req, reply) => { reply.type('text/html; charset=utf-8').send(REAL); });
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const port = Number(new URL(address).port);
  t.after(async () => { await app.close(); await lab.close(); });

  const human = await request(port, '/pricing', HUMAN_HEADERS);
  assert.equal(human.status, 200);
  assert.match(human.body, /REAL APP/);
  assert.match(human.body, /\/_[A-Za-z0-9]{5}\/t\/[A-Za-z0-9]{10}/);

  const results = [];
  for (let i = 0; i < 8; i++) {
    const r = await request(port, '/pricing', CURL);
    results.push(r);
    if (r.status === 429) break;
  }
  assert.match(results[0].body, /REAL APP/);
  const fake = results.find((r) => !r.body.includes('REAL APP') && /\/_[A-Za-z0-9]{5}\/t\//.test(r.body));
  assert.ok(fake, 'expected a labyrinth page from fastify plugin');
  assert.ok(results.some((r) => r.status === 429));
});
