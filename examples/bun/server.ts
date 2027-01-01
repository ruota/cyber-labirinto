// Bun example: bun run examples/bun/server.ts
import { createFetchLabirinto } from 'cyber-labirinto/adapters/fetch';

const lab = createFetchLabirinto({ preset: 'balanced', secret: process.env.LABIRINTO_SECRET });

Bun.serve({
  port: 3000,
  async fetch(request) {
    const decision = lab.inspect(request);
    if (decision.action === 'pass' || decision.action === 'monitor') {
      const real = new Response('<h1>Real SaaS</h1>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
      return lab.wrap(real, decision);
    }
    return lab.respond(decision, request);
  },
});

console.log('Bun server on http://localhost:3000');
