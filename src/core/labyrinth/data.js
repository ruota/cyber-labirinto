// Fake-data generators. Pages are derived from a PRNG keyed by the deployment
// secret, the opaque botId, the URL and the cursor: content is unpredictable
// from the outside (no seed can be inferred) yet stable when the same URL is
// fetched again, like a real app. Credentials are realistic-looking and
// registered as honeytokens through `onSecret`. Emails use fictional domains
// and IPs come from RFC 5737 ranges; no email is ever sent and no real person
// is represented.
import fakeData from './fake_data.generated.js';
import { prng, keyedTag, TAG_CHARS } from '../hash.js';

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const LOWER = 'abcdefghijklmnopqrstuvwxyz0123456789';
const HEX = '0123456789abcdef';
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const SECRET_CHARS = ALNUM + '!@#%^*-_';
const B64_CHARS = ALNUM + '+/';
const DOC_IPS = ['192.0.2', '198.51.100', '203.0.113'];
const DAY = 86400000;

export const fake = fakeData;

export function todayMs(now = Date.now()) {
  return Math.floor(now / DAY) * DAY + 12 * 3600000;
}

export function makeGen(seed, opts = {}) {
  const r = prng(seed);
  const onSecret = typeof opts.onSecret === 'function' ? opts.onSecret : null;
  const secretKey = typeof opts.secret === 'string' ? opts.secret : '';
  const register = (value) => {
    if (onSecret && typeof value === 'string' && value.length >= 12) {
      try { onSecret(value); } catch { /* never break rendering because of reporting */ }
    }
    return value;
  };
  // Seals a fake credential with a keyed tag: looks like random characters but
  // can be verified by any instance sharing the deployment secret (no shared
  // registry required). Tag length is part of the credential length.
  const seal = (body, alphabet = TAG_CHARS.alnum) => (secretKey ? body + keyedTag(secretKey, body, 8, alphabet) : body);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const int = (min, max) => min + Math.floor(r() * (max - min + 1));
  const str = (alphabet, n) => {
    let s = '';
    for (let i = 0; i < n; i++) s += alphabet[Math.floor(r() * alphabet.length)];
    return s;
  };
  const first = () => pick(fakeData.firstNames);
  const last = () => pick(fakeData.lastNames);
  const name = () => first() + ' ' + last();
  const domain = () => (r() < 0.65 ? pick(fakeData.domains) : pick(fakeData.consumerDomains || fakeData.domains));
  const email = () => (first() + '.' + last() + int(1, 99)).toLowerCase() + '@' + domain();
  const DAY_MS = DAY;
  const base = todayMs();
  const iso = (daysBack) => new Date(base - int(0, daysBack) * DAY_MS).toISOString().slice(0, 10);
  const stamp = (daysBack = 7) => new Date(base - int(0, daysBack * DAY_MS)).toISOString().replace('T', ' ').slice(0, 19);
  const ip = () => pick(DOC_IPS) + '.' + int(1, 254);
  const money = (min, max) => (int(min * 100, max * 100) / 100).toFixed(2);
  const uuid = () => str(HEX, 8) + '-' + str(HEX, 4) + '-4' + str(HEX, 3) + '-' + str(HEX, 4) + '-' + str(HEX, 12);
  const brand = () => pick(fakeData.brandPrefixes) + pick(fakeData.brandSuffixes);
  const tagline = () => pick(fakeData.taglines);

  function user() {
    const fn = first();
    const ln = last();
    return {
      id: 'usr_' + str(LOWER, 12),
      name: fn + ' ' + ln,
      email: (fn + '.' + ln + int(1, 99)).toLowerCase() + '@' + domain(),
      plan: pick(fakeData.plans),
      status: pick(fakeData.statuses),
      role: pick(fakeData.roles),
      mrr: money(0, 490),
      created: iso(800),
      seen: stamp(2),
      country: pick(fakeData.countries),
      last4: String(int(1000, 9999)),
      ip: ip(),
    };
  }

  function invoice() {
    return {
      id: 'INV-2026-' + String(int(1000, 99999)),
      amount: money(9, 4900),
      status: pick(['paid', 'paid', 'paid', 'open', 'overdue', 'void']),
      date: iso(400),
      last4: String(int(1000, 9999)),
      customer: email(),
    };
  }

  function logLine() {
    const lvl = pick(fakeData.logLevels);
    const msg = pick(fakeData.logMessages);
    return `${stamp(1)} ${lvl.padEnd(5)} [req_${str(LOWER, 8)}] ${ip()} "${msg}"`;
  }

  function file() {
    return { name: pick(fakeData.files), size: pick(fakeData.fileSizes), modified: stamp(120) };
  }

  return {
    r, pick, int, str, first, last, name, email, iso, stamp, ip, money, uuid, brand, tagline,
    user, invoice, logLine, file,
    app: () => pick(fakeData.apps),
    region: () => pick(fakeData.regions),
    page: () => pick(fakeData.sitePages),
    dir: () => pick(fakeData.dirs),
    activity: (who) => `${who || name()} ${pick(fakeData.activityVerbs)}`,
    // Realistic-looking credentials. None carries a marker: reuse is detected
    // through the internal honeytoken registry.
    apiKey: () => register(seal('ak_' + pick(['live', 'test']) + '_' + str(ALNUM, 20))),
    stripeKey: () => register(seal('sk_live_' + str(ALNUM, 16))),
    webhookSecret: () => register(seal('whsec_' + str(ALNUM, 24))),
    refreshToken: () => register(seal('rt_' + str(ALNUM, 22))),
    awsAccessKey: () => register(seal('AKIA' + str(UPPER, 8), TAG_CHARS.upper)),
    awsSecret: () => register(seal(str(B64_CHARS, 32), TAG_CHARS.b64)),
    dbPassword: () => register(seal(str(SECRET_CHARS, 16))),
    jwtSecret: () => register(seal(str(ALNUM, 40))),
    smtpPassword: () => register(seal(str(ALNUM, 12))),
    session: () => 'sess_' + str(B62, 32),
    csrf: () => 'csrf_' + str(B62, 24),
    jwt: () => 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + str(ALNUM, 48) + '.' + str(ALNUM, 43),
    digits: (n) => str('0123456789', n),
  };
}
