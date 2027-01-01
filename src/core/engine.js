// Orchestrator: identity -> rolling behaviour -> detection -> policy -> response
// descriptor. Adapters translate the descriptor into HTTP. Everything here is
// synchronous, allocation-light and portable (no Node APIs).
import { resolveConfig } from './config.js';
import { Detector, pathHash } from './detector.js';
import { decide } from './policy.js';
import { BoundedStore } from './store.js';
import { Labyrinth } from './labyrinth/index.js';
import { token } from './hash.js';

const EVENT_THROTTLE_MS = 5000;

export class Engine {
  constructor(userConfig = {}) {
    this.cfg = resolveConfig(userConfig);
    this.detector = new Detector(this.cfg.rules);
    this.labyrinth = new Labyrinth(this.cfg);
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

  botId(info) {
    return token(this.cfg.secret, 'bot', info.ip || '', info.ua || '');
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
    const botId = this.botId(info);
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

    const isTrap = info.path.startsWith(cfg.trapPrefix || '/__cl/');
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
    if (now - rec.window.start > this.velocityWindowMs) {
      rec.window.start = now;
      rec.window.count = 0;
    }
    rec.window.count++;
    rec.times.push(now);
    if (rec.times.length > 12) rec.times.shift();
    rec.paths.push(pathHash(info.path));
    if (rec.paths.length > 20) rec.paths.shift();

    // --- fast path: already blocked, skip detection entirely ---
    if (rec.blockedUntil > now) {
      const dec = decide({ rec, now, cfg });
      this.counters.block++;
      this.store.set(botId, rec);
      this.emit('block', botId, rec, info, rec.score, []);
      return this.blockResult(botId, rec, info, rec.score, [], dec);
    }

    // --- detection + decayed scoring ---
    const res = this.detector.inspect(info, rec, cfg);
    if (res.hard) {
      if (res.reasons[0].id === 'credential.reuse') this.counters.honeytokens++;
      else this.counters.honeytokens++;
    }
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
      const page = this.labyrinth.respond({ botId, path: info.path, query: info.query, method: info.method });
      return { action: 'tarpit', botId, score, reasons: res.reasons, page, inject: false };
    }

    if (dec.shadow && dec.wouldBe === 'tarpit') this.counters.shadowTarpit++;
    if (dec.shadow && dec.wouldBe === 'block') this.counters.shadowBlock++;

    if (dec.action === 'monitor') {
      this.counters.monitor++;
      if (score >= cfg.thresholds.suspect) this.emit('monitor', botId, rec, info, score, res.reasons);
      this.store.set(botId, rec);
      return { action: 'monitor', botId, score, reasons: res.reasons, shadowWouldBe: dec.wouldBe, inject: !!cfg.injectHoneypots };
    }

    this.counters.pass++;
    this.store.set(botId, rec);
    return { action: 'pass', botId, score, reasons: res.reasons, goodBot: res.goodBot, inject: !!cfg.injectHoneypots };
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
      out.page = this.labyrinth.respond({ botId, path: '/__cl/check', query: '', method: 'GET' });
    } else if (mode === 'tarpit') {
      out.page = this.labyrinth.respond({ botId, path: info.path, query: info.query, method: info.method });
    }
    return out;
  }

  recordResponse(botId, status) {
    if (status !== 404 && status !== 401) return;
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

  snippetFor(botId) {
    return this.labyrinth.snippet(botId);
  }

  metrics() {
    return { ...this.counters, store: this.store.stats() };
  }

  close() {
    this.store.close();
  }
}
