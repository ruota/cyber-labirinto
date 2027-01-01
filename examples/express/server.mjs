// Express 5 example: npm i express cyber-labirinto
import express from 'express';
import { createLabirinto } from 'cyber-labirinto';

const lab = createLabirinto({
  preset: 'balanced',
  // Keep a stable secret across instances (trap ids / bot ids use it).
  secret: process.env.LABIRINTO_SECRET,
  // Behind Nginx/Cloudflare with one proxy appending the client IP:
  trustProxy: 1,
  // Optional reporting:
  // webhook: { url: process.env.LABIRINTO_WEBHOOK, secret: process.env.LABIRINTO_WEBHOOK_SECRET },
  onEvent: (e) => console.log(`[labirinto] ${e.event} score=${e.score} ${e.method} ${e.path}`),
});

const app = express();
app.use(lab.middleware()); // humans pass through, bots get the maze

app.get('/', (req, res) => res.type('html').send('<h1>Real SaaS</h1>'));
app.get('/pricing', (req, res) => res.type('html').send('<h1>Pricing</h1>'));
app.get('/api/data', (req, res) => res.json({ real: true, data: [] }));

// Protected metrics endpoint (optional).
app.get('/__labirinto/metrics', (req, res) => {
  const token = process.env.LABIRINTO_METRICS_TOKEN;
  if (token && req.query.token !== token) return res.status(404).end();
  import('cyber-labirinto').then(({ metricsText }) => res.type('text/plain').send(metricsText(lab.engine, { tarpit_active: lab.pool.size })));
});

app.listen(3000, () => console.log('http://localhost:3000'));
