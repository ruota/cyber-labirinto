// Fake-data generators. Pages are seeded with fresh CSPRNG entropy on every
// request, so content is random, unpredictable and never repeats; cursors and
// tokens are random too. Zero storage is required. All emails use reserved
// .example domains and all IPs come from RFC 5737 documentation ranges: no real
// person or host is ever represented.
import fakeData from './fake_data.generated.js';
import { prng } from '../hash.js';

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const LOWER = 'abcdefghijklmnopqrstuvwxyz0123456789';
const HEX = '0123456789abcdef';
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const DOC_IPS = ['192.0.2', '198.51.100', '203.0.113'];
const EPOCH = Date.UTC(2026, 0, 1, 12, 0, 0);
const DAY = 86400000;

export const fake = fakeData;

export function makeGen(seed) {
  const r = prng(seed);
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
  const email = () => (first() + '.' + last() + int(1, 99)).toLowerCase() + '@' + pick(fakeData.domains);
  const iso = (daysBack) => new Date(EPOCH - int(0, daysBack) * DAY).toISOString().slice(0, 10);
  const stamp = (daysBack = 7) => new Date(EPOCH - int(0, daysBack * DAY)).toISOString().replace('T', ' ').slice(0, 19);
  const ip = () => pick(DOC_IPS) + '.' + int(1, 254);
  const money = (min, max) => (int(min * 100, max * 100) / 100).toFixed(2);
  const uuid = () => str(HEX, 8) + '-' + str(HEX, 4) + '-4' + str(HEX, 3) + '-' + str(HEX, 4) + '-' + str(HEX, 12);

  function user() {
    const fn = first();
    const ln = last();
    return {
      id: 'usr_' + str(LOWER, 12),
      name: fn + ' ' + ln,
      email: (fn + '.' + ln + int(1, 99)).toLowerCase() + '@' + pick(fakeData.domains),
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

  function apiKey() {
    return 'clh_' + pick(['live', 'test']) + '_' + str(ALNUM, 24);
  }

  return {
    r, pick, int, str, first, last, name, email, iso, stamp, ip, money, uuid,
    user, invoice, logLine, file, apiKey,
    brand: () => pick(fakeData.brands),
    tagline: () => pick(fakeData.taglines),
    app: () => pick(fakeData.apps),
    region: () => pick(fakeData.regions),
    page: () => pick(fakeData.sitePages),
    dir: () => pick(fakeData.dirs),
    activity: (who) => `${who || name()} ${pick(fakeData.activityVerbs)}`,
    awsAccessKey: () => 'AKIA' + str(UPPER, 16),
    awsSecret: () => 'clh_' + str(ALNUM, 40),
    stripeKey: () => 'clh_sk_live_' + str(ALNUM, 24),
    session: () => 'sess_' + str(B62, 32),
    csrf: () => 'csrf_' + str(B62, 24),
    jwt: () => 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + str(ALNUM, 48) + '.' + str(ALNUM, 43),
    digits: (n) => str('0123456789', n),
  };
}
