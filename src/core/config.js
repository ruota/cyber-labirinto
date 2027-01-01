import rules from './rules.generated.js';
import { randomSecret, token } from './hash.js';

export const VERSION = '0.1.0';

export const DEFAULTS = {
  preset: 'balanced',
  // 'enforce' = tarpit + block, 'monitor' = never interfere (shadow mode), 'off' = disable everything
  mode: 'enforce',
  secret: null,
  // false = use socket address; number N = take the N-th X-Forwarded-For entry from the right
  trustProxy: false,
  allowVerifiedBots: true,
  // Optional sync hook: (info) => true | false | null. Return false to treat a
  // "good bot" UA as fake, true to trust it, null to fall back to UA matching.
  verifyBot: null,
  // Optional sync allowlist: (info) => boolean. Allowed requests bypass everything.
  allow: null,
  ignorePaths: [],
  protectPaths: null,
  maxEntries: 50000,
  ttlMs: 3600000,
  sweepIntervalMs: 30000,
  injectHoneypots: true,
  injectMaxBytes: 131072,
  // null = derived per deployment from the secret (e.g. "/_k3J9x/")
  trapPrefix: null,
  // 'deny' = 429 + Retry-After, 'blackhole' = endless fake "security check" page, 'tarpit' = maze
  blockMode: 'deny',
  tarpit: {
    enabled: true,
    maxConcurrent: 1000,
    bytesPerSecond: 64000,
    chunkSize: 512,
    tickMs: 200,
    maxDurationMs: 600000,
    maxBytesPerStream: 2000000,
    pageDelay: { min: 120, max: 650 },
    // +/- fraction of randomness applied to stream chunk pacing
    pacingJitter: 0.3,
  },
  webhook: null,
  logFile: null,
  onEvent: null,
  // null = leave the framework's own Server header alone
  serverHeader: null,
  // Opt-in: issue a first-party cookie so identity survives IP rotation
  identityCookie: false,
  identityCookieName: 'cl_sid',
  thresholds: null,
  labyrinth: { brand: null },
  metricsToken: null,
  now: Date.now,
};

function assertPositiveNumber(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`cyber-labirinto: config.${name} must be a positive number`);
  }
}

export function resolveConfig(user = {}) {
  const cfg = { ...DEFAULTS, ...user };
  const presets = rules.presets;
  if (user.preset && !presets[user.preset]) {
    throw new Error(`cyber-labirinto: unknown preset "${user.preset}" (available: ${Object.keys(presets).join(', ')})`);
  }
  const basePreset = presets[cfg.preset] || presets.balanced;
  cfg.thresholds = { ...basePreset, ...(user.thresholds || {}) };
  cfg.tarpit = { ...DEFAULTS.tarpit, ...(user.tarpit || {}) };
  cfg.tarpit.pageDelay = { ...DEFAULTS.tarpit.pageDelay, ...((user.tarpit && user.tarpit.pageDelay) || {}) };
  cfg.labyrinth = { ...DEFAULTS.labyrinth, ...(user.labyrinth || {}) };
  cfg.secret = user.secret || randomSecret();
  if (!cfg.trapPrefix) cfg.trapPrefix = '/_' + token(cfg.secret, 'trapPrefix').slice(0, 5) + '/';
  cfg.rules = rules;

  assertPositiveNumber('thresholds.halfLifeMs', cfg.thresholds.halfLifeMs);
  assertPositiveNumber('thresholds.tarpit', cfg.thresholds.tarpit);
  assertPositiveNumber('thresholds.block', cfg.thresholds.block);
  assertPositiveNumber('tarpit.bytesPerSecond', cfg.tarpit.bytesPerSecond);
  assertPositiveNumber('tarpit.tickMs', cfg.tarpit.tickMs);
  assertPositiveNumber('tarpit.maxConcurrent', cfg.tarpit.maxConcurrent);
  assertPositiveNumber('maxEntries', cfg.maxEntries);
  if (!['enforce', 'monitor', 'off'].includes(cfg.mode)) {
    throw new Error(`cyber-labirinto: invalid mode "${cfg.mode}"`);
  }
  if (!['deny', 'blackhole', 'tarpit'].includes(cfg.blockMode)) {
    throw new Error(`cyber-labirinto: invalid blockMode "${cfg.blockMode}"`);
  }
  return cfg;
}
