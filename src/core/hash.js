// Portable, synchronous hashing + PRNG helpers. No Node/Crypto APIs required,
// so the same code runs in Node, Deno, Bun and Cloudflare Workers.
// cyrb53/token are used for stable opaque identities (botId) and per-bot brand
// derivation. Everything a client can SEE (page data, cursors, trap links,
// sitemap tokens) is generated from OS entropy via randomSeed/randomId, so a
// bot cannot infer the seed, predict content, or recognise the maze across
// requests/restarts.

const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch; i < str.length; i++) {
    ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export function b62(n, len = 10) {
  let x = Math.abs(Math.floor(Number(n) || 0));
  let out = '';
  for (let i = 0; i < len; i++) {
    out = B62[x % 62] + out;
    x = Math.floor(x / 62);
  }
  return out;
}

export function token(secret, ...parts) {
  return b62(cyrb53(secret + '\u0002' + parts.join('\u0001')), 10);
}

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// Small, fast, well-distributed PRNG (sfc32). Deterministic for a given seed.
export function prng(seedStr) {
  const s = cyrb53(String(seedStr));
  let a = s >>> 0 || 1;
  let b = Math.floor(s / 4294967296) >>> 0 || 2;
  let c = 0x9e3779b9;
  let d = 0x243f6a88;
  const step = () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) step();
  const r = () => step();
  r.int = (n) => Math.floor(step() * n);
  r.pick = (arr) => arr[Math.floor(step() * arr.length)];
  r.bool = (p = 0.5) => step() < p;
  r.range = (min, max) => min + Math.floor(step() * (max - min + 1));
  return r;
}

// Unpredictable, unbiased base62 identifier from the platform CSPRNG.
// 62*4 = 248: bytes >= 248 are rejected, so every character is uniform.
export function randomId(len = 12) {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function') {
    let out = '';
    const bytes = new Uint8Array(len);
    while (out.length < len) {
      c.getRandomValues(bytes);
      for (let i = 0; i < bytes.length && out.length < len; i++) {
        if (bytes[i] < 248) out += B62[bytes[i] % 62];
      }
    }
    return out;
  }
  let out = '';
  for (let i = 0; i < len; i++) out += B62[Math.floor(Math.random() * 62)];
  return out;
}

// Fresh 128-bit entropy per maze request, used to seed the page PRNG.
export function randomSeed() {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function') {
    const b = new Uint32Array(4);
    c.getRandomValues(b);
    return b[0].toString(36) + b[1].toString(36) + b[2].toString(36) + b[3].toString(36);
  }
  return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const TAG_ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const TAG_UPPER = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const TAG_B64 = TAG_ALNUM + '+/';
const TAG_ALPHABETS = [TAG_ALNUM, TAG_UPPER, TAG_B64];
export const TAG_CHARS = { alnum: TAG_ALNUM, upper: TAG_UPPER, b64: TAG_B64 };
const TAG_LEN = 8;

// Keyed tag: deterministic for (secret, body), looks like random characters of
// the requested alphabet. Used to seal fake credentials so any instance that
// shares the deployment secret can verify them without shared state.
export function keyedTag(secret, body, len = TAG_LEN, alphabet = TAG_ALNUM) {
  const r = prng(secret + '\u0003tag\u0003' + body);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[Math.floor(r() * alphabet.length)];
  return out;
}

export function verifyTag(secret, candidate) {
  if (typeof candidate !== 'string' || candidate.length < 12 || candidate.length > 160) return false;
  const body = candidate.slice(0, -TAG_LEN);
  const tag = candidate.slice(-TAG_LEN);
  for (let i = 0; i < TAG_ALPHABETS.length; i++) {
    if (keyedTag(secret, body, TAG_LEN, TAG_ALPHABETS[i]) === tag) return true;
  }
  return false;
}

// Cursors are opaque strings that embed the page number followed by a keyed
// tag: `3.k3J9xQ2aBc`. Re-fetching the same cursor yields the same page.
export function cursorPage(value) {
  const m = /^(\d{1,9})\./.exec(String(value || ''));
  return m ? Number(m[1]) : 1;
}

export function randomSecret() {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = new Uint8Array(24);
    c.getRandomValues(bytes);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += B62[bytes[i] % 62];
    return 'cl_' + s;
  }
  return 'cl_' + b62(cyrb53(String(Math.random()) + ':' + Date.now()), 16);
}
