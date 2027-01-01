// Cheap, deterministic bot detector. Every request costs a handful of regex
// tests and O(1) record updates. Rules live in rules/detection.json so the JS
// and Python implementations stay in sync.
import { fnv1a } from './hash.js';

const BROWSER_UA = /Mozilla\/\d/;
const CRED_RE = /(?:^|[^A-Za-z0-9])clh_[A-Za-z0-9_]{6,}/;
const GOOD_BOT_STRONG_PATH = 30;

// JSON rules use the portable `(?i)` prefix (supported natively by Python's
// re module); JS RegExp needs it translated into the `i` flag.
function compileRe(source) {
  if (source.startsWith('(?i)')) return new RegExp(source.slice(4), 'i');
  return new RegExp(source);
}

function compileRules(rules) {
  const ua = rules.uaPatterns.map((r) => ({ id: r.id, weight: r.weight, re: compileRe(r.re) }));
  const paths = rules.pathPatterns.map((r) => ({ id: r.id, weight: r.weight, re: compileRe(r.re) }));
  return {
    ua,
    paths,
    goodBots: compileRe(rules.goodBots),
    weights: rules.weights,
    preset: rules.presets,
    credPrefix: (rules.honeytoken && rules.honeytoken.prefix) || 'clh_',
  };
}

export class Detector {
  constructor(rules) {
    this.r = compileRules(rules);
  }

  // info: { path, query, method, headers (lowercase), ua }
  // rec: rolling record, already updated with the current request by the engine
  inspect(info, rec, cfg) {
    const w = this.r.weights;
    const reasons = [];
    let delta = 0;
    const add = (id, weight) => {
      if (weight > 0) {
        reasons.push({ id, weight });
        delta += weight;
      }
    };

    const h = info.headers || {};
    const path = info.path || '/';
    const query = info.query || '';

    // 1. Honeytoken credentials (clh_...) anywhere a client would send them.
    const credScan = `${path}?${query}\u0000${h.authorization || ''}\u0000${h.cookie || ''}\u0000${h['x-api-key'] || ''}\u0000${h.referer || ''}`;
    if (CRED_RE.test(credScan)) {
      return { delta: w.credentialReuse, reasons: [{ id: 'credential.reuse', weight: w.credentialReuse }], hard: true };
    }

    // 2. Trap namespace: humans never request /__cl/...
    const trapPrefix = cfg.trapPrefix || '/__cl/';
    if (path.startsWith(trapPrefix)) {
      return { delta: w.honeytoken, reasons: [{ id: 'honeytoken.trap', weight: w.honeytoken }], hard: true };
    }

    // 3. Known vulnerability / secret-file probes.
    let pathMax = 0;
    let pathMatches = 0;
    let pathId = null;
    for (let i = 0; i < this.r.paths.length; i++) {
      const rule = this.r.paths[i];
      if (rule.re.test(path)) {
        pathMatches++;
        if (rule.weight > pathMax) {
          pathMax = rule.weight;
          pathId = rule.id;
        }
      }
    }
    if (pathMax > 0) {
      add(pathId, pathMax);
      if (pathMatches > 1) add('path.multi', w.pathSecondMatch || 5);
    }

    // 4. Declared good bots (search engines, uptime monitors, social previews).
    const ua = info.ua || '';
    if (cfg.allowVerifiedBots !== false && ua && this.r.goodBots.test(ua)) {
      let verdict = null;
      if (typeof cfg.verifyBot === 'function') {
        try {
          verdict = cfg.verifyBot(info);
        } catch {
          verdict = null;
        }
      }
      if (verdict !== false) {
        if (pathMax >= GOOD_BOT_STRONG_PATH) {
          // Claims to be Googlebot but probes /.env: not a good bot.
          add('ua.fakeGoodBot', w.fakeGoodBot);
        } else {
          return { delta: 0, reasons: [], hard: false, goodBot: true };
        }
      } else {
        add('ua.fakeGoodBot', w.fakeGoodBot);
      }
    }

    // 5. User-Agent signals (highest-weight match only, avoids double counting).
    if (!ua) {
      add('ua.missing', w.uaMissing);
    } else {
      let uaMax = 0;
      let uaId = null;
      for (let i = 0; i < this.r.ua.length; i++) {
        const rule = this.r.ua[i];
        if (rule.weight > uaMax && rule.re.test(ua)) {
          uaMax = rule.weight;
          uaId = rule.id;
        }
      }
      if (uaMax > 0) add(uaId, uaMax);

      if (BROWSER_UA.test(ua)) {
        const accept = h.accept || '';
        if (!h['accept-language']) add('header.noAcceptLanguage', w.browserNoAcceptLanguage);
        if (!accept || accept.trim() === '*/*' || (!accept.includes('text/html') && !accept.includes('application/json'))) {
          add('header.acceptStar', w.browserAcceptStar);
        }
        if (!h['sec-fetch-mode'] && !h['sec-fetch-site']) add('header.noSecFetch', w.browserNoSecFetch);
        if (!h['accept-encoding']) add('header.noAcceptEncoding', w.browserNoAcceptEncoding);
      }
    }

    // 6. Cookies: real browsers carry them on navigations/API calls, but not
    //    necessarily on static subresources or CORS preflights.
    if (!h.cookie && !info.subresource && !info.preflight) add('session.noCookies', w.noCookies);

    // 7. Rolling behaviour (signals collected by the engine in `rec`).
    if (rec.window && rec.window.count > w.velocity.free) {
      const extra = rec.window.count - w.velocity.free;
      add('behavior.velocity', Math.min(w.velocity.max, extra * w.velocity.perExtra));
    }

    const times = rec.times;
    if (times && times.length >= w.regularity.minSamples + 1) {
      const n = Math.min(times.length, 8);
      let sum = 0;
      let sq = 0;
      for (let i = times.length - n + 1; i < times.length; i++) {
        const gap = times[i] - times[i - 1];
        sum += gap;
        sq += gap * gap;
      }
      const k = n - 1;
      const mean = sum / k;
      if (mean > 0) {
        const variance = Math.max(0, sq / k - mean * mean);
        const cv = Math.sqrt(variance) / mean;
        if (cv < w.regularity.cvBelow) add('behavior.regularTiming', w.regularity.weight);
      }
    }

    if (rec.total >= w.notFound.minSamples && rec.notFound / rec.total > w.notFound.ratioAbove) {
      add('behavior.notFoundRate', w.notFound.weight);
    }

    if (rec.paths && rec.paths.length >= w.pathDiversity.window) {
      const distinct = new Set(rec.paths).size;
      if (distinct > w.pathDiversity.distinctAbove) add('behavior.pathDiversity', w.pathDiversity.weight);
    }

    return { delta, reasons, hard: false };
  }
}

export function pathHash(path) {
  return fnv1a(path);
}
