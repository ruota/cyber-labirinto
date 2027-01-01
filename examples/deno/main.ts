// Deno example: deno run --allow-net examples/deno/main.ts
// Import from npm (or a local path during development).
import { createFetchLabirinto } from 'npm:cyber-labirinto/adapters/fetch';

const lab = createFetchLabirinto({ preset: 'balanced', secret: Deno.env.get('LABIRINTO_SECRET') });

function realApp(req: Request): Response {
  const url = new URL(req.url);
  if (url.pathname === '/pricing') return new Response('<h1>Real pricing</h1>', { headers: { 'content-type': 'text/html' } });
  return new Response(JSON.stringify({ real: true }), { headers: { 'content-type': 'application/json' } });
}

Deno.serve({ port: 8000 }, async (req) => {
  const decision = lab.inspect(req);
  if (decision.action === 'pass' || decision.action === 'monitor') {
    return lab.wrap(realApp(req), decision);
  }
  return lab.respond(decision, req);
});
