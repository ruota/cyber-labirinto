// Node-only tarpit scheduler. One single interval drives every active slow
// connection, so thousands of trapped bots cost one timer and O(active) work
// per tick. A global token-bucket budget caps total outbound bytes/second; each
// connection is additionally capped in bytes and duration. Backpressure-aware.

export class TarpitPool {
  constructor({
    maxConcurrent = 1000,
    bytesPerSecond = 64000,
    chunkSize = 512,
    tickMs = 200,
    maxDurationMs = 600000,
    maxBytesPerStream = 2000000,
    pacingJitter = 0,
  } = {}) {
    this.maxConcurrent = maxConcurrent;
    this.bytesPerSecond = bytesPerSecond;
    this.chunkSize = chunkSize;
    this.tickMs = tickMs;
    this.maxDurationMs = maxDurationMs;
    this.maxBytesPerStream = maxBytesPerStream;
    this.pacingJitter = Math.max(0, Math.min(0.9, Number(pacingJitter) || 0));
    this.entries = [];
    this.timer = null;
    this.last = 0;
    this.budget = 0;
    this.active = 0;
    this.totalConnections = 0;
    this.totalBytes = 0;
    this.totalFinished = 0;
    this.rejected = 0;
    this.cursor = 0;
  }

  get size() {
    return this.entries.length;
  }

  ensureTimer() {
    if (this.timer) return;
    this.last = Date.now();
    this.timer = setInterval(() => this.tick(), this.tickMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  // Returns a handle {done} or null when the pool is full.
  add({ res, generator, contentType = 'text/html; charset=utf-8', maxBytes, maxDurationMs, serverHeader = null, extraHeaders = null }) {
    if (this.entries.length >= this.maxConcurrent) {
      this.rejected++;
      return null;
    }
    this.ensureTimer();
    const now = Date.now();
    const entry = {
      res, generator, contentType,
      chunk: null, offset: 0, paused: false, closed: false,
      sent: 0,
      nextAt: 0,
      maxBytes: Math.min(maxBytes || this.maxBytesPerStream, this.maxBytesPerStream),
      deadline: now + Math.min(maxDurationMs || this.maxDurationMs, this.maxDurationMs),
      startedAt: now,
      onDrain: null, onClose: null,
    };
    entry.onDrain = () => { entry.paused = false; };
    entry.onClose = () => { this.remove(entry); };
    res.on('drain', entry.onDrain);
    res.on('close', entry.onClose);

    try {
      res.statusCode = 200;
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (serverHeader) res.setHeader('Server', serverHeader);
      if (res.removeHeader) res.removeHeader('X-Powered-By');
      if (extraHeaders) for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
      res.flushHeaders?.();
    } catch {
      this.remove(entry);
      return null;
    }

    this.entries.push(entry);
    this.totalConnections++;
    this.active = this.entries.length;
    return { entry, pool: this };
  }

  tick(now = Date.now()) {
    const n = this.entries.length;
    if (n === 0) {
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
      this.active = 0;
      return;
    }
    const dt = Math.min(Math.max(0, now - this.last), 2000);
    this.last = now;
    // token bucket with a small burst allowance (2 ticks worth)
    this.budget = Math.min(this.budget + (this.bytesPerSecond * dt) / 1000, (this.bytesPerSecond * this.tickMs * 2) / 1000);

    // Snapshot + rotating start index: with a tight budget only a few entries
    // can be written per tick, so always starting at index 0 would starve the
    // rest. Each tick resumes where the previous one stopped.
    const snapshot = this.entries.slice();
    let idx = this.cursor % snapshot.length;
    let visited = 0;
    let finishedAny = false;
    while (visited < snapshot.length && this.budget > 0) {
      const entry = snapshot[idx];
      idx = (idx + 1) % snapshot.length;
      visited++;
      if (!entry || entry.removed) continue;
      if (now < entry.nextAt) continue;
      if (now >= entry.deadline || entry.sent >= entry.maxBytes) {
        this.finish(entry);
        finishedAny = true;
        continue;
      }
      if (entry.paused) continue;

      if (entry.chunk === null) {
        const next = this.pull(entry);
        if (next === null) { this.finish(entry); finishedAny = true; continue; }
      }

      const remaining = entry.chunk.length - entry.offset;
      const budgetLeft = entry.maxBytes - entry.sent;
      const take = Math.min(this.chunkSize, remaining, Math.floor(this.budget), budgetLeft);
      if (take <= 0) continue;

      const piece = entry.offset === 0 && take === entry.chunk.length
        ? entry.chunk
        : entry.chunk.slice(entry.offset, entry.offset + take);
      entry.offset += take;
      if (entry.offset >= entry.chunk.length) { entry.chunk = null; entry.offset = 0; }

      let ok = true;
      try {
        ok = entry.res.write(piece);
      } catch {
        this.remove(entry);
        finishedAny = true;
        continue;
      }
      const bytes = piece.length;
      entry.sent += bytes;
      this.totalBytes += bytes;
      this.budget -= bytes;
      if (this.pacingJitter > 0) {
        entry.nextAt = now + this.tickMs * (1 + (Math.random() * 2 - 1) * this.pacingJitter);
      }
      if (ok === false) entry.paused = true;
      if (entry.sent >= entry.maxBytes || now >= entry.deadline) {
        this.finish(entry);
        finishedAny = true;
      }
    }
    this.cursor = idx;
    if (finishedAny) this.active = this.entries.length;
  }

  pull(entry) {
    try {
      const r = entry.generator.next();
      if (r.done || r.value == null) return null;
      entry.chunk = String(r.value);
      entry.offset = 0;
      return entry.chunk;
    } catch {
      return null;
    }
  }

  remove(entry) {
    if (entry.removed) return;
    entry.removed = true;
    entry.closed = true;
    try {
      entry.res.removeListener('drain', entry.onDrain);
      entry.res.removeListener('close', entry.onClose);
    } catch { /* ignore */ }
    const idx = this.entries.indexOf(entry);
    if (idx !== -1) this.entries.splice(idx, 1);
    try { entry.generator.return?.(); } catch { /* ignore */ }
    this.active = this.entries.length;
  }

  finish(entry) {
    if (entry.removed) return;
    this.totalFinished++;
    try {
      entry.generator.return?.();
    } catch { /* ignore */ }
    try {
      entry.res.end();
    } catch { /* ignore */ }
    this.remove(entry);
  }

  stats() {
    return {
      active: this.entries.length,
      maxConcurrent: this.maxConcurrent,
      bytesPerSecond: this.bytesPerSecond,
      totalConnections: this.totalConnections,
      totalBytes: this.totalBytes,
      totalFinished: this.totalFinished,
      rejected: this.rejected,
    };
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const entry of [...this.entries]) this.finish(entry);
    this.entries = [];
    this.active = 0;
  }
}
