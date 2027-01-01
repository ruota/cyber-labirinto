// Cyber Labirinto — public API (Node entry point).
// Edge runtimes (Workers, Deno, Bun, Next.js) should import the pure-ESM
// subpath `cyber-labirinto/adapters/fetch` instead, which has no Node imports.
export { Engine } from './src/core/engine.js';
export { resolveConfig, DEFAULTS, VERSION } from './src/core/config.js';
export { Detector } from './src/core/detector.js';
export { BoundedStore } from './src/core/store.js';
export { Labyrinth } from './src/core/labyrinth/index.js';
export { Reporter, metricsText } from './src/core/reporter.js';
export { TarpitPool } from './src/adapters/tarpit.js';
export { createLabirinto } from './src/adapters/node.js';
export { createFetchLabirinto } from './src/adapters/fetch.js';
export { createFastifyLabirinto } from './src/adapters/fastify.js';
export { createProxyServer } from './src/adapters/proxy.js';
