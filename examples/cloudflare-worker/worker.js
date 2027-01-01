// Cloudflare Worker example.
// Bundle `cyber-labirinto` (zero deps, no Node APIs in the fetch adapter).
import { createFetchLabirinto } from 'cyber-labirinto/adapters/fetch';

let lab = null;
function getLab(env) {
  if (!lab) {
    lab = createFetchLabirinto({
      preset: 'balanced',
      secret: env.LABIRINTO_SECRET, // wrangler secret put LABIRINTO_SECRET
      // Edge gives us the client IP in cf-connecting-ip; no trustProxy needed.
      onEvent: (e) => console.log(JSON.stringify(e)),
    });
  }
  return lab;
}

export default {
  async fetch(request, env, ctx) {
    const l = getLab(env);
    const decision = l.inspect(request);

    // Humans / monitor traffic: fetch the real origin and inject the honeypot.
    if (decision.action === 'pass' || decision.action === 'monitor') {
      const response = await fetch(request);
      return l.wrap(response, decision);
    }

    // Tarpit / block: fake pages, paced endless exports, or 429 / blackhole.
    return l.respond(decision, request);
  },
};
