// Orchestrator: identity -> rolling behaviour -> detection -> policy -> response
// descriptor. Adapters translate the descriptor into HTTP. Everything here is
// synchronous, allocation-light and portable (no Node APIs).
import { resolveConfig } from './config.js';
import { Detector, pathHash } from './detector.js';
import { decide } from './policy.js';
import { BoundedStore } from './store.js';
import { Labyrinth } from './labyrinth/index.js';
import { token, randomId, verifyTag } from './hash.js';

const EVENT_THROTTLE_MS = 5000;
// Static subresources are fetched in bursts by real browsers: they must not
// feed velocity / timing / path-diversity counters (or a single page load
// would look like a bot). They are still inspected for probes and honeytokens.
const STATIC_RE = /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|eot|otf|mp4|webm|mp3|ogg|wav|pdf|wasm|zip|gz|br)$/i;

export class Engine {
  constructor(userConfig = {}) {
    this.cfg = resolveConfig(userConfig);
    this.detector = new Detector(this.cfg.rules);
    this.labyrinth = new Labyrinth(this.cfg, { onSecret: (value) => this.registerSecret(value) });
    this.secretStore = new BoundedStore({
      maxEntries: 100000, ttlMs: 86400000, sweepIntervalMs: 60000, now: this.cfg.now,
    });
    this.sidRe = new RegExp('(?:^|;\\s*)' + this.cfg.identityCookieName + '=([A-Za-z0-9]{16,40})');
    this.store = new BoundedStore({
      maxEntries: this.cfg.maxEntries,
      ttlMs: this.cfg.ttlMs,
      sweepIntervalMs: this.cfg.sweepIntervalMs,
      now: this.cfg.now,
    });
    this.now = this.cfg.now;
    this.velocityWindowMs = this.cfg.rules.weights.velocity.windowMs;
    this.counters = {
      requests: 0, pass: 0, monitor: 0, tarpit: 0, block: 0, allowlisted: 0,
      ignored: 0, honeytokens: 0, probes: 0, shadowTarpit: 0, shadowBlock: 0, events: 0,
    };
    this.onEvent = typeof this.cfg.onEvent === 'function' ? this.cfg.onEvent : null;
  }

  botId(info, sid = null) {
    if (sid) return token(this.cfg.secret, 'bot', 'sid', sid);
    return token(this.cfg.secret, 'bot', info.ip || '', info.ua || '');
  }

  // Credentials handed out by the maze (realistic-looking API keys, DB
  // passwords, AWS secrets, ...) are hashed into a bounded registry. If any
  // client later presents one anywhere in the request, it is a honeytoken hit.
  registerSecret(value) {
    if (typeof value !== 'string' || value.length < 12) return;
    this.secretStore.set(token(this.cfg.secret, 'cred', value), 1);
  }

  findIssuedCredential(info) {
    const secret = this.cfg.secret;
    const hasRegistry = this.secretStore.size > 0;
    const h = info.headers || {};
    const candidates = [];
    const push = (v) => {
      if (typeof v !== 'string') return;
      const t = v.trim();
      if (t.length >= 12 && t.length <= 200) candidates.push(t);
    };
    if (h.authorization) {
      const a = String(h.authorization);
      push(a);
      const sp = a.indexOf(' ');
      if (sp !== -1) push(a.slice(sp + 1));
    }
    push(h['x-api-key']);
    if (h.cookie) {
      for (const part of String(h.cookie).split(';')) {
        const eq = part.indexOf('=');
        if (eq !== -1) push(part.slice(eq + 1));
      }
    }
    if (info.query) {
      for (const part of String(info.query).split('&')) {
        const eq = part.indexOf('=');
        const raw = eq === -1 ? '' : part.slice(eq + 1);
        if (raw) {
          try { push(decodeURIComponent(raw)); } catch { /* keep raw */ }
          push(raw);
        }
      }
    }
    for (const seg of String(info.path || '').split('/')) push(seg);
    let checked = 0;
    for (const cand of candidates) {
      if (checked++ >= 40) break;
      if (cand === this.cfg.identityCookieName) continue;
      if (hasRegistry && this.secretStore.get(token(secret, 'cred', cand))) return true;
      // Stateless verification: sealed credentials carry a keyed tag, so any
      // instance sharing the secret recognises them even without the registry.
      if (cand.length >= 12 && cand.length <= 64 && verifyTag(secret, cand)) return true;
    }
    return false;
  }

  newRecord(now) {
    return {
      score: 0, lastScoreAt: now, firstSeen: now, lastSeen: now, requests: 0,
      window: { start: now, count: 0 }, times: [], paths: [],
      notFound: 0, total: 0, offenses: 0, blockedUntil: 0,
      lastEventAt: 0, lastEventAction: '',
    };
  }

  inspect(rawInfo) {
    const cfg = this.cfg;
    const now = this.now();
    const headers = rawInfo.headers || {};
    const info = {
      ip: rawInfo.ip || '',
      path: rawInfo.path || '/',
      query: rawInfo.query || '',
      method: String(rawInfo.method || 'GET').toUpperCase(),
      headers,
      ua: rawInfo.ua !== undefined ? rawInfo.ua : (headers['user-agent'] || ''),
    };
    let sid = null;
    if (cfg.identityCookie && headers.cookie) {
      const m = this.sidRe.exec(String(headers.cookie));
      if (m) sid = m[1];
    }
    const issueSid = cfg.identityCookie && !sid ? randomId(24) : null;
    const botId = this.botId(info, sid);
    this.counters.requests++;

    // allowlist hook: bypass everything (API partners, synthetic monitors, ...)
    if (typeof cfg.allow === 'function') {
      let ok = false;
      try { ok = !!cfg.allow(info); } catch { ok = false; }
      if (ok) {
        this.counters.allowlisted++;
        this.counters.pass++;
        return { action: 'pass', botId, score: 0, reasons: [], allowlisted: true, inject: false };
      }
    }

    const isTrap = info.path.startsWith(cfg.trapPrefix);
    if (!isTrap) {
      if (cfg.ignorePaths && cfg.ignorePaths.some((p) => info.path.startsWith(p))) {
        this.counters.ignored++;
        this.counters.pass++;
        return { action: 'pass', botId, score: 0, reasons: [], ignored: true, inject: false };
      }
      if (cfg.protectPaths && cfg.protectPaths.length && !cfg.protectPaths.some((p) => info.path.startsWith(p))) {
        this.counters.pass++;
        return { action: 'pass', botId, score: 0, reasons: [], inject: false };
      }
    }

    if (cfg.mode === 'off') {
      this.counters.pass++;
      return { action: 'pass', botId, score: 0, reasons: [], inject: false };
    }

    let rec = this.store.get(botId);
    if (!rec) rec = this.newRecord(now);

    // --- rolling behaviour update (O(1), bounded arrays) ---
    rec.requests++;
    rec.total++;
    rec.lastSeen = now;
    const isStatic = (info.method === 'GET' || info.method === 'HEAD') && STATIC_RE.test(info.path);
    info.subresource = isStatic;
    info.preflight = info.method === 'OPTIONS';
    if (!isStatic) {
      if (now - rec.window.start > this.velocityWindowMs) {
        rec.window.start = now;
        rec.window.count = 0;
      }
      rec.window.count++;
      rec.times.push(now);
      if (rec.times.length > 12) rec.times.shift();
      rec.paths.push(pathHash(info.path));
      if (rec.paths.length > 20) rec.paths.shift();
    }

    // --- fast path: already blocked, skip detection entirely ---
    if (rec.blockedUntil > now) {
      const dec = decide({ rec, now, cfg });
      this.counters.block++;
      this.store.set(botId, rec);
      this.emit('block', botId, rec, info, rec.score, []);
      return this.blockResult(botId, rec, info, rec.score, [], dec);
    }

    // --- detection + decayed scoring ---
    let res;
    if (this.findIssuedCredential(info)) {
      const w = cfg.rules.weights.credentialReuse;
      res = { delta: w, reasons: [{ id: 'credential.reuse', weight: w }], hard: true, via: 'registry' };
    } else {
      res = this.detector.inspect(info, rec, cfg);
    }
    if (res.hard) this.counters.honeytokens++;
    if (res.reasons.some((r) => r.id.startsWith('path.') && r.weight >= 30)) this.counters.probes++;

    const dt = Math.max(0, now - rec.lastScoreAt);
    const decayed = rec.score * Math.pow(2, -dt / cfg.thresholds.halfLifeMs);
    rec.score = Math.min(500, decayed + res.delta);
    rec.lastScoreAt = now;

    const dec = decide({ rec, now, cfg });
    const score = rec.score;

    if (dec.action === 'block') {
      this.counters.block++;
      rec.lastEventAt = 0; // force an event for this escalation
      this.emit('block', botId, rec, info, score, res.reasons);
      this.store.set(botId, rec);
      return this.blockResult(botId, rec, info, score, res.reasons, dec);
    }

    if (dec.action === 'tarpit') {
      this.counters.tarpit++;
      this.emit('tarpit', botId, rec, info, score, res.reasons);
      this.store.set(botId, rec);
      const page = this.labyrinth.respond({ botId, path: info.path, query: info.query, method: info.method, state: rec.maze || (rec.maze = {}) });
      return { action: 'tarpit', botId, score, reasons: res.reasons, page, inject: false };
    }

    if (dec.shadow && dec.wouldBe === 'tarpit') this.counters.shadowTarpit++;
    if (dec.shadow && dec.wouldBe === 'block') this.counters.shadowBlock++;

    if (dec.action === 'monitor') {
      this.counters.monitor++;
      if (score >= cfg.thresholds.suspect) this.emit('monitor', botId, rec, info, score, res.reasons);
      this.store.set(botId, rec);
      return { action: 'monitor', botId, score, reasons: res.reasons, shadowWouldBe: dec.wouldBe, inject: !!cfg.injectHoneypots, issueSid };
    }

    this.counters.pass++;
    this.store.set(botId, rec);
    return { action: 'pass', botId, score, reasons: res.reasons, goodBot: res.goodBot, inject: !!cfg.injectHoneypots, issueSid };
  }

  blockResult(botId, rec, info, score, reasons, dec) {
    const cfg = this.cfg;
    const mode = cfg.blockMode;
    const out = {
      action: 'block', botId, score, reasons,
      blockUntil: dec.blockUntil || rec.blockedUntil,
      retryAfterSec: dec.retryAfterSec || Math.max(1, Math.ceil((rec.blockedUntil - this.now()) / 1000)),
      offense: dec.offense || rec.offenses || 1,
      mode,
    };
    if (mode === 'blackhole') {
      out.page = this.labyrinth.respond({ botId, path: cfg.trapPrefix + 'check', query: '', method: 'GET', state: rec.maze || (rec.maze = {}) });
    } else if (mode === 'tarpit') {
      out.page = this.labyrinth.respond({ botId, path: info.path, query: info.query, method: info.method, state: rec.maze || (rec.maze = {}) });
    }
    return out;
  }

  recordResponse(botId, status, path = '') {
    if (status !== 404 && status !== 401) return;
    if (path && STATIC_RE.test(path)) return;
    const rec = this.store.get(botId);
    if (!rec) return;
    rec[status === 404 ? 'notFound' : 'notFound']++;
  }

  emit(action, botId, rec, info, score, reasons) {
    if (!this.onEvent) return;
    const now = this.now();
    if (rec.lastEventAction === action && now - rec.lastEventAt < EVENT_THROTTLE_MS) return;
    rec.lastEventAction = action;
    rec.lastEventAt = now;
    this.counters.events++;
    const event = {
      ts: new Date(now).toISOString(),
      event: action,
      botId,
      score: Math.round(score),
      reasons,
      method: info.method,
      path: String(info.path).slice(0, 200),
      ua: String(info.ua || '').slice(0, 160),
    };
    if (this.cfg.includeIp) event.ip = info.ip;
    try {
      this.onEvent(event);
    } catch {
      // reporting must never break request handling
    }
  }

  snippetFor(botId, path = '') {
    return this.labyrinth.snippet(botId, path);
  }

  metrics() {
    return { ...this.counters, store: this.store.stats(), issuedCredentials: this.secretStore.size };
  }

  close() {
    this.store.close();
    this.secretStore.close();
  }
}
