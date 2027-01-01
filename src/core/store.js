// Bounded in-memory store: LRU + TTL + max entries. Zero dependencies, O(1)
// operations, safe to run in workers and long-lived processes.
//
// Records are keyed by botId (hash of client signals) and hold the rolling
// suspicion score and behaviour counters. Memory is hard-capped: when the cap
// is reached the least-recently-used record is evicted.

export class BoundedStore {
  constructor({ maxEntries = 50000, ttlMs = 3600000, sweepIntervalMs = 30000, now = Date.now } = {}) {
    this.maxEntries = Math.max(1, maxEntries);
    this.ttlMs = ttlMs;
    this.now = now;
    this.map = new Map();
    this.evictions = 0;
    this.expirations = 0;
    this.timer = null;
    if (sweepIntervalMs > 0 && typeof setInterval === 'function') {
      this.timer = setInterval(() => this.sweep(), sweepIntervalMs);
      if (typeof this.timer.unref === 'function') this.timer.unref();
    }
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.map.delete(key);
      this.expirations++;
      return undefined;
    }
    // refresh LRU position
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs = this.ttlMs) {
    const entry = { value, expiresAt: this.now() + ttlMs };
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, entry);
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
      this.evictions++;
    }
    return value;
  }

  delete(key) {
    return this.map.delete(key);
  }

  has(key) {
    return this.get(key) !== undefined;
  }

  get size() {
    return this.map.size;
  }

  sweep(now = this.now()) {
    let removed = 0;
    for (const [key, entry] of this.map) {
      if (entry.expiresAt <= now) {
        this.map.delete(key);
        removed++;
      }
    }
    this.expirations += removed;
    return removed;
  }

  clear() {
    this.map.clear();
  }

  stats() {
    return {
      size: this.map.size,
      maxEntries: this.maxEntries,
      ttlMs: this.ttlMs,
      evictions: this.evictions,
      expirations: this.expirations,
    };
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.map.clear();
  }
}
