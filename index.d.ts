export type Preset = 'gentle' | 'balanced' | 'strict' | 'paranoid';
export type Mode = 'enforce' | 'monitor' | 'off';
export type BlockMode = 'deny' | 'blackhole' | 'tarpit';
export type Action = 'pass' | 'monitor' | 'tarpit' | 'block';

export interface Thresholds {
  suspect: number;
  tarpit: number;
  block: number;
  halfLifeMs: number;
  blockBaseMs: number;
  blockMaxMs: number;
}

export interface TarpitOptions {
  enabled?: boolean;
  maxConcurrent?: number;
  bytesPerSecond?: number;
  chunkSize?: number;
  tickMs?: number;
  maxDurationMs?: number;
  maxBytesPerStream?: number;
  pageDelay?: { min: number; max: number };
}

export interface WebhookOptions {
  url: string;
  secret?: string;
  batchSize?: number;
  flushMs?: number;
  maxQueue?: number;
  retryBaseMs?: number;
}

export interface RequestInfo {
  ip: string;
  path: string;
  query: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
  ua: string;
}

export interface Reason {
  id: string;
  weight: number;
}

export interface BotEvent {
  ts: string;
  event: 'monitor' | 'tarpit' | 'block';
  botId: string;
  score: number;
  reasons: Reason[];
  method: string;
  path: string;
  ua: string;
  ip?: string;
}

export interface LabirintoConfig {
  preset?: Preset;
  mode?: Mode;
  secret?: string;
  trustProxy?: boolean | number;
  allowVerifiedBots?: boolean;
  verifyBot?: ((info: RequestInfo) => boolean | null) | null;
  allow?: ((info: RequestInfo) => boolean) | null;
  ignorePaths?: string[];
  protectPaths?: string[] | null;
  maxEntries?: number;
  ttlMs?: number;
  sweepIntervalMs?: number;
  injectHoneypots?: boolean;
  injectMaxBytes?: number;
  trapPrefix?: string;
  blockMode?: BlockMode;
  tarpit?: TarpitOptions;
  webhook?: WebhookOptions | null;
  logFile?: string | null;
  onEvent?: ((event: BotEvent) => void) | null;
  serverHeader?: string;
  thresholds?: Partial<Thresholds>;
  labyrinth?: { brand?: string | null };
  metricsToken?: string | null;
  includeIp?: boolean;
  now?: () => number;
}

export interface LabyrinthPage {
  kind: string;
  status: number;
  contentType: string;
  body?: string;
  stream?: Generator<string>;
  delayMs: number;
}

export interface Decision {
  action: Action;
  botId: string;
  score: number;
  reasons: Reason[];
  inject?: boolean;
  allowlisted?: boolean;
  ignored?: boolean;
  goodBot?: boolean;
  shadowWouldBe?: string;
  page?: LabyrinthPage;
  mode?: BlockMode;
  blockUntil?: number;
  retryAfterSec?: number;
  offense?: number;
}

export interface Metrics {
  requests: number;
  pass: number;
  monitor: number;
  tarpit: number;
  block: number;
  allowlisted: number;
  ignored: number;
  honeytokens: number;
  probes: number;
  shadowTarpit: number;
  shadowBlock: number;
  events: number;
  store: { size: number; maxEntries: number; ttlMs: number; evictions: number; expirations: number };
}

export interface TarpitStats {
  active: number;
  maxConcurrent: number;
  bytesPerSecond: number;
  totalConnections: number;
  totalBytes: number;
  totalFinished: number;
  rejected: number;
}

export interface NodeLabirinto {
  engine: Engine;
  cfg: Required<LabirintoConfig>;
  pool: TarpitPool;
  reporter: Reporter | null;
  version: string;
  middleware(): (req: any, res: any, next?: (err?: any) => void) => void;
  handle(req: any, res: any): boolean;
  metrics(): Metrics;
  close(): Promise<void>;
}

export interface FetchLabirinto {
  engine: Engine;
  cfg: Required<LabirintoConfig>;
  version: string;
  inspect(request: Request): Decision & { info?: RequestInfo };
  respond(decision: Decision, request?: Request): Promise<Response>;
  wrap(response: Response, decision: Decision): Promise<Response>;
  fetch(request: Request, handler?: (req: Request) => Response | Promise<Response>): Promise<Response | null>;
  metrics(): Metrics;
  close(): void;
}

export interface ProxyServer {
  lab: NodeLabirinto;
  engine: Engine;
  server: import('node:http').Server;
  listen(): Promise<import('node:net').AddressInfo>;
  close(): Promise<void>;
}

export class Engine {
  constructor(config?: LabirintoConfig);
  cfg: Required<LabirintoConfig>;
  store: BoundedStore;
  labyrinth: Labyrinth;
  counters: Record<string, number>;
  onEvent: ((event: BotEvent) => void) | null;
  botId(info: { ip?: string; ua?: string }): string;
  inspect(info: Partial<RequestInfo>): Decision;
  recordResponse(botId: string, status: number): void;
  snippetFor(botId: string): string;
  metrics(): Metrics;
  close(): void;
}

export class Detector {
  constructor(rules: unknown);
  inspect(info: RequestInfo, rec: Record<string, any>, cfg: Required<LabirintoConfig>): { delta: number; reasons: Reason[]; hard: boolean; goodBot?: boolean };
}

export class BoundedStore {
  constructor(options?: { maxEntries?: number; ttlMs?: number; sweepIntervalMs?: number; now?: () => number });
  get(key: string): any;
  set(key: string, value: any, ttlMs?: number): any;
  delete(key: string): boolean;
  has(key: string): boolean;
  readonly size: number;
  sweep(now?: number): number;
  clear(): void;
  stats(): { size: number; maxEntries: number; ttlMs: number; evictions: number; expirations: number };
  close(): void;
}

export class Labyrinth {
  constructor(cfg: Required<LabirintoConfig>);
  brandFor(botId: string): string;
  snippet(botId: string): string;
  respond(req: { botId: string; path?: string; query?: string; method?: string }): LabyrinthPage;
}

export class TarpitPool {
  constructor(options?: TarpitOptions);
  readonly size: number;
  add(entry: { res: any; generator: Generator<string>; contentType?: string; maxBytes?: number; maxDurationMs?: number; serverHeader?: string | null }): { entry: unknown; pool: TarpitPool } | null;
  tick(now?: number): void;
  stats(): TarpitStats;
  stop(): void;
}

export class Reporter {
  constructor(options?: { logFile?: string | null; webhook?: WebhookOptions | null });
  handle(event: BotEvent): void;
  flush(): Promise<void>;
  close(): Promise<void>;
  stats: { queued: number; sent: number; failed: number; dropped: number; fileErrors: number };
}

export function resolveConfig(user?: LabirintoConfig): Required<LabirintoConfig>;
export function metricsText(engine: Engine, extra?: Record<string, number>): string;
export function createLabirinto(config?: LabirintoConfig): NodeLabirinto;
export function createFetchLabirinto(config?: LabirintoConfig): FetchLabirinto;
export function createFastifyLabirinto(config?: LabirintoConfig): { lab: NodeLabirinto; plugin: (fastify: any) => Promise<void> };
export function createProxyServer(options: LabirintoConfig & { upstream: string; host?: string; port?: number }): ProxyServer;
export const DEFAULTS: Required<LabirintoConfig>;
export const VERSION: string;
