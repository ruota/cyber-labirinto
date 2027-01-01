import { createFetchLabirinto } from '../src/adapters/fetch.js';

const lab = createFetchLabirinto({
  secret: 'runtime-smoke',
  tarpit: { pageDelay: { min: 0, max: 0 }, bytesPerSecond: 200000, chunkSize: 128, maxBytesPerStream: 600 },
});
const REAL = '<!doctype html><html><body><h1>REAL RUNTIME</h1></body></html>';

const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    const decision = lab.inspect(req);
    if (decision.action === 'pass' || decision.action === 'monitor') {
      return lab.wrap(new Response(REAL, { headers: { 'content-type': 'text/html; charset=utf-8' } }), decision);
    }
    return lab.respond(decision, req);
  },
});

console.log(JSON.stringify({ port: server.port }));
