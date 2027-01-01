// Fastify adapter. Usage:
//   import Fastify from 'fastify';
//   import { createFastifyLabirinto } from 'cyber-labirinto/adapters/fastify';
//   const { plugin, lab } = createFastifyLabirinto({ preset: 'balanced' });
//   await Fastify().register(plugin);
import { createLabirinto, toNodeInfo, respondNode, attachHoneypotInjector } from './node.js';

export function createFastifyLabirinto(userConfig = {}) {
  const lab = createLabirinto(userConfig);
  const engine = lab.engine;
  const cfg = engine.cfg;

  const plugin = async function cyberLabirintoPlugin(fastify) {
    fastify.addHook('onRequest', (request, reply, done) => {
      const info = toNodeInfo(request.raw, cfg);
      let decision;
      try {
        decision = engine.inspect(info);
      } catch {
        return done();
      }
      if (decision.action === 'pass' || decision.action === 'monitor') {
        if (decision.issueSid) {
          try { reply.raw.setHeader('Set-Cookie', `${cfg.identityCookieName}=${decision.issueSid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`); } catch { /* ignore */ }
        }
        if (decision.inject && cfg.injectHoneypots && info.method !== 'HEAD') {
          try { attachHoneypotInjector(reply.raw, engine.snippetFor(decision.botId, info.path), cfg.injectMaxBytes); } catch { /* ignore */ }
        }
        reply.raw.on('finish', () => engine.recordResponse(decision.botId, reply.raw.statusCode, info.path));
        return done();
      }
      reply.hijack();
      respondNode(reply.raw, decision, cfg, lab.pool);
      return undefined;
    });
  };
  if (typeof Symbol === 'function' && Symbol.for) {
    try { plugin[Symbol.for('skip-override')] = true; } catch { /* ignore */ }
  }

  return { lab, plugin };
}
