// Infinite, deterministic content streams. Each generator yields small string
// chunks forever; the tarpit pool paces them with a global byte budget, so a
// single slow connection costs almost no CPU and bounded memory.
export const STREAMS = {
  usersCsv(gen) {
    return (function* () {
      yield 'id,email,name,plan,status,mrr,created_at,card_last4,api_key\n';
      for (;;) {
        let chunk = '';
        for (let i = 0; i < 8; i++) {
          const u = gen.user();
          chunk += `${u.id},${u.email},${u.name},${u.plan},${u.status},${u.mrr},${u.created},${u.last4},${gen.apiKey()}\n`;
        }
        yield chunk;
      }
    })();
  },

  invoicesCsv(gen) {
    return (function* () {
      yield 'invoice_id,customer,amount,currency,status,issued_at,card_last4\n';
      for (;;) {
        let chunk = '';
        for (let i = 0; i < 8; i++) {
          const v = gen.invoice();
          chunk += `${v.id},${v.customer},${v.amount},EUR,${v.status},${v.date},${v.last4}\n`;
        }
        yield chunk;
      }
    })();
  },

  apiNdjson(gen) {
    return (function* () {
      for (;;) {
        let chunk = '';
        for (let i = 0; i < 6; i++) {
          const u = gen.user();
          chunk += JSON.stringify({
            id: u.id, object: 'user', name: u.name, email: u.email, plan: u.plan,
            status: u.status, mrr: Number(u.mrr), country: u.country,
            created_at: u.created, last_seen_at: u.seen, api_key: gen.apiKey(),
          }) + '\n';
        }
        yield chunk;
      }
    })();
  },

  logsNdjson(gen) {
    return (function* () {
      for (;;) {
        let chunk = '';
        for (let i = 0; i < 6; i++) {
          chunk += JSON.stringify({
            ts: gen.stamp(1), level: gen.pick(['info', 'info', 'info', 'warn', 'error']),
            request_id: 'req_' + gen.str('abcdef0123456789', 10), ip: gen.ip(),
            message: gen.pick(['request completed', 'session refreshed', 'export job finished', 'webhook delivered', 'cache miss', 'rate limit window reset']),
          }) + '\n';
        }
        yield chunk;
      }
    })();
  },

  backupSql(gen) {
    return (function* () {
      yield '-- PostgreSQL database dump\n-- Dumped from database version 15.4\nSET statement_timeout = 0;\nSET client_encoding = \'UTF8\';\n\n';
      for (;;) {
        let chunk = '';
        for (let i = 0; i < 6; i++) {
          const u = gen.user();
          chunk += `INSERT INTO public.users (id, email, name, password_hash, api_key, plan, created_at) VALUES ('${u.id}', '${u.email}', '${u.name}', '$2y$10$${gen.str('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789./', 53)}', '${gen.apiKey()}', '${u.plan}', '${u.created} 09:${gen.digits(2)}:${gen.digits(2)}');\n`;
        }
        yield chunk;
      }
    })();
  },
};
