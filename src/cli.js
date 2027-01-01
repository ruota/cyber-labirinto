#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { args[key] = next; i++; }
      else args[key] = true;
    } else {
      args._.push(a);
    }
  }
  return args;
}

const HELP = `
  Cyber Labirinto ${'0.1.0'} — endless maze for malicious bots

  Usage:
    cyber-labirinto demo [--port 8099] [--strict]
        Start a fake SaaS protected by Cyber Labirinto (browser vs curl demo).

    cyber-labirinto proxy --upstream http://127.0.0.1:3000 [options]
        Standalone reverse proxy in front of any stack.
        Options: --port 8080 --host 127.0.0.1 --preset balanced|gentle|strict|paranoid
                 --mode enforce|monitor --webhook <url> --webhook-secret <secret>
                 --log-file <path> --trust-proxy <hops> --block-mode deny|blackhole|tarpit
                 --metrics-token <token>   (exposes /__labirinto/metrics?token=...)

    cyber-labirinto bench
        Run the micro-benchmarks.

    cyber-labirinto version
    cyber-labirinto help
`;

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const cmd = args._[0] || 'help';

  if (cmd === 'version' || args.version) {
    console.log('cyber-labirinto 0.1.0');
    return;
  }
  if (cmd === 'help' || args.help) {
    console.log(HELP);
    return;
  }
  if (cmd === 'demo') {
    const mod = await import(pathToFileURL(join(root, 'demo/server.mjs')).href);
    await mod.startDemo({ port: Number(args.port || 8099), strict: !!args.strict });
    return;
  }
  if (cmd === 'proxy') {
    const { createProxyServer } = await import(pathToFileURL(join(root, 'src/adapters/proxy.js')).href);
    const upstream = args.upstream;
    if (!upstream || upstream === true) {
      console.error('error: --upstream is required, e.g. --upstream http://127.0.0.1:3000');
      process.exit(1);
    }
    const config = { preset: args.preset || 'balanced', mode: args.mode || 'enforce' };
    if (args['webhook']) config.webhook = { url: args['webhook'], secret: args['webhook-secret'] || '' };
    if (args['log-file']) config.logFile = args['log-file'];
    if (args['trust-proxy']) config.trustProxy = Number(args['trust-proxy']) || false;
    if (args['block-mode']) config.blockMode = args['block-mode'];
    if (args['metrics-token']) config.metricsToken = args['metrics-token'];
    const proxy = createProxyServer({
      upstream,
      host: args.host || '127.0.0.1',
      port: Number(args.port || 8080),
      ...config,
    });
    const addr = await proxy.listen();
    console.log(`Cyber Labirinto proxy listening on http://${addr.address}:${addr.port} -> ${upstream}`);
    console.log(`preset=${config.preset} mode=${config.mode} blockMode=${config.blockMode || 'deny'}`);
    const shutdown = async () => { await proxy.close(); process.exit(0); };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }
  if (cmd === 'bench') {
    await import(pathToFileURL(join(root, 'bench/bench.mjs')).href);
    return;
  }
  console.error(`unknown command: ${cmd}\n${HELP}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
