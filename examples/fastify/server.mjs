// Fastify 5 example: npm i fastify cyber-labirinto
import Fastify from 'fastify';
import { createFastifyLabirinto } from 'cyber-labirinto/adapters/fastify';

const { plugin, lab } = createFastifyLabirinto({
  preset: 'balanced',
  secret: process.env.LABIRINTO_SECRET,
  trustProxy: 1,
  onEvent: (e) => console.log(`[labirinto] ${e.event} score=${e.score} ${e.method} ${e.path}`),
});

const app = Fastify({ logger: true });
await app.register(plugin); // onRequest hook, applies to the root scope

app.get('/', async (req, reply) => reply.type('text/html').send('<h1>Real SaaS</h1>'));
app.get('/pricing', async (req, reply) => reply.type('text/html').send('<h1>Pricing</h1>'));
app.get('/api/data', async () => ({ real: true, data: [] }));

await app.listen({ port: 3000 });
console.log('labirinto metrics:', lab.metrics());
