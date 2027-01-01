// Micro-benchmarks: detection throughput, maze page rendering, stream generation.
// Run: npm run bench
import { performance } from 'node:perf_hooks';
import { Engine } from '../src/core/engine.js';

function bench(name, iterations, fn) {
  // warmup
  for (let i = 0; i < Math.min(iterations, 2000); i++) fn(i);
  const start = performance.now();
  for (let i = 0; i < iterations; i++) fn(i);
  const ms = performance.now() - start;
  const ops = (iterations / ms) * 1000;
  console.log(`${name.padEnd(44)} ${Math.round(ops).toLocaleString('en-US').padStart(12)} ops/s  (${ms.toFixed(1)} ms / ${iterations.toLocaleString('en-US')} ops)`);
  return { name, ops, ms };
}

const engine = new Engine({ preset: 'balanced', secret: 'bench-secret', injectHoneypots: false });

const humanHeaders = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
  'accept-encoding': 'gzip, deflate, br',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  cookie: 'session=abc',
};
const botHeaders = { 'user-agent': 'python-requests/2.31.0', accept: '*/*' };

const results = [];
results.push(bench('detect: human navigation', 200000, (i) => {
  engine.inspect({ ip: '203.0.113.' + (i % 200), path: '/pricing', method: 'GET', headers: humanHeaders });
  engine.store.clear();
}));

results.push(bench('detect: bot probe (curl/.env)', 200000, (i) => {
  engine.inspect({ ip: '198.51.100.' + (i % 200), path: '/.env', method: 'GET', headers: botHeaders });
  engine.store.clear();
}));

results.push(bench('detect: tarpitted bot (blocked fast path)', 200000, (i) => {
  engine.inspect({ ip: '192.0.2.10', path: '/admin/users', method: 'GET', headers: botHeaders });
}));

const { Labyrinth } = await import('../src/core/labyrinth/index.js');
const lab = new Labyrinth(engine.cfg);
const botId = 'BOTBOTBOT0';
const paths = ['/dashboard', '/admin/users', '/api/v1/users', '/.env', '/sitemap-abc123.xml', '/robots.txt', '/login', '/export/users.csv'];
results.push(bench('labyrinth: render fake page', 50000, (i) => {
  lab.respond({ botId, path: paths[i % paths.length], query: 'cursor=c' + (i % 50), method: 'GET' });
}));

results.push(bench('labyrinth: infinite stream chunk', 200000, (i) => {
  const page = lab.respond({ botId, path: '/export/users.csv', query: 'cursor=x' + (i % 10), method: 'GET' });
  page.stream.next();
}));

const mem = process.memoryUsage();
console.log(`\nmemory: rss=${(mem.rss / 1048576).toFixed(1)} MB heapUsed=${(mem.heapUsed / 1048576).toFixed(1)} MB`);
console.log(`store: ${JSON.stringify(engine.store.stats())}`);
engine.close();
