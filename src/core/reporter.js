// Node-only reporting helpers: JSONL file, batched webhook with HMAC signature,
// Prometheus text metrics. All network/file operations are best-effort and never
// block or break request handling.
import { createHmac } from 'node:crypto';
import { appendFile } from 'node:fs/promises';

export class Reporter {
  constructor({ logFile = null, webhook = null } = {}) {
    this.logFile = logFile;
    this.url = webhook && webhook.url ? webhook.url : null;
    this.secret = (webhook && webhook.secret) || '';
    this.batchSize = (webhook && webhook.batchSize) || 50;
    this.flushMs = (webhook && webhook.flushMs) || 2000;
    this.maxQueue = (webhook && webhook.maxQueue) || 2000;
    this.retryBaseMs = (webhook && webhook.retryBaseMs) || 250;
    this.queue = [];
    this.timer = null;
    this.sending = false;
    this.stats = { queued: 0, sent: 0, failed: 0, dropped: 0, fileErrors: 0 };
    this.fileQueue = Promise.resolve();
  }

  handle(event) {
    if (this.logFile) {
      const line = JSON.stringify(event) + '\n';
      // Serialised appends: preserves event order on disk and lets close() wait.
      this.fileQueue = this.fileQueue
        .then(() => appendFile(this.logFile, line))
        .catch(() => { this.stats.fileErrors++; });
    }
    if (this.url) {
      if (this.queue.length >= this.maxQueue) {
        this.queue.shift();
        this.stats.dropped++;
      }
      this.queue.push(event);
      this.stats.queued++;
      this.schedule();
    }
  }

  schedule() {
    if (this.timer || this.sending) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush().catch(() => {});
    }, this.flushMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  async flush() {
    if (this.sending || !this.url || this.queue.length === 0) return;
    this.sending = true;
    try {
      while (this.queue.length > 0) {
        const batch = this.queue.splice(0, this.batchSize);
        const body = JSON.stringify({ events: batch, sent_at: new Date().toISOString() });
        const headers = {
          'content-type': 'application/json',
          'user-agent': 'cyber-labirinto/0.1.0',
          'x-cyber-labirinto-event': 'bot-events',
        };
        if (this.secret) {
          headers['x-cyber-labirinto-signature'] = 'sha256=' + createHmac('sha256', this.secret).update(body).digest('hex');
        }
        let delivered = false;
        for (let attempt = 0; attempt < 3 && !delivered; attempt++) {
          if (attempt > 0) {
            await new Promise((resolve) => {
              const t = setTimeout(resolve, this.retryBaseMs * 2 ** attempt);
              if (typeof t.unref === 'function') t.unref();
            });
          }
          try {
            const res = await fetch(this.url, {
              method: 'POST',
              headers,
              body,
              signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined,
            });
            if (res.ok) {
              delivered = true;
              this.stats.sent += batch.length;
            } else if (attempt === 2) {
              this.stats.failed += batch.length;
            }
          } catch {
            if (attempt === 2) this.stats.failed += batch.length;
          }
        }
      }
    } finally {
      this.sending = false;
      if (this.queue.length > 0) this.schedule();
    }
  }

  async close() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.flush().catch(() => {});
    await this.fileQueue.catch(() => {});
  }
}

export function metricsText(engine, extra = {}) {
  const m = engine.metrics();
  const lines = [];
  const counter = (name, help, value) => {
    lines.push(`# HELP ${name} ${help}`);
    lines.push(`# TYPE ${name} counter`);
    lines.push(`${name} ${value}`);
  };
  counter('cyberlabirinto_requests_total', 'Requests inspected', m.requests);
  counter('cyberlabirinto_pass_total', 'Requests passed through', m.pass);
  counter('cyberlabirinto_monitor_total', 'Requests flagged for monitoring', m.monitor);
  counter('cyberlabirinto_tarpit_total', 'Requests sent into the labyrinth', m.tarpit);
  counter('cyberlabirinto_block_total', 'Requests blocked', m.block);
  counter('cyberlabirinto_allowlisted_total', 'Requests allowed by allowlist hook', m.allowlisted);
  counter('cyberlabirinto_honeytokens_total', 'Honeytoken credentials or trap links hit', m.honeytokens);
  counter('cyberlabirinto_probes_total', 'Known vulnerability path probes', m.probes);
  counter('cyberlabirinto_shadow_tarpit_total', 'Would-be tarpits in monitor mode', m.shadowTarpit);
  counter('cyberlabirinto_shadow_block_total', 'Would-be blocks in monitor mode', m.shadowBlock);
  counter('cyberlabirinto_events_total', 'Events emitted to reporters', m.events);
  lines.push('# HELP cyberlabirinto_store_entries Bot records currently in memory');
  lines.push('# TYPE cyberlabirinto_store_entries gauge');
  lines.push(`cyberlabirinto_store_entries ${m.store.size}`);
  lines.push('# HELP cyberlabirinto_store_evictions_total Records evicted from the bounded store');
  lines.push('# TYPE cyberlabirinto_store_evictions_total counter');
  lines.push(`cyberlabirinto_store_evictions_total ${m.store.evictions}`);
  for (const [k, v] of Object.entries(extra)) {
    lines.push(`# TYPE cyberlabirinto_${k} gauge`);
    lines.push(`cyberlabirinto_${k} ${v}`);
  }
  return lines.join('\n') + '\n';
}
