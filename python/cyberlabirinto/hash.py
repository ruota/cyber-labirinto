"""Portable hashing/PRNG helpers. Everything a client can see is generated from
OS entropy (secrets / os.urandom), so content is random and unpredictable."""
import os
import random
import secrets

B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
_ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
TAG_UPPER = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
TAG_B64 = _ALNUM + "+/"
TAG_ALPHABETS = (_ALNUM, TAG_UPPER, TAG_B64)
TAG_CHARS = {"alnum": _ALNUM, "upper": TAG_UPPER, "b64": TAG_B64}
TAG_LEN = 8


def _imul(a, b):
    return ((a & 0xFFFFFFFF) * (b & 0xFFFFFFFF)) & 0xFFFFFFFF


def cyrb53(s, seed=0):
    h1 = (0xDEADBEEF ^ seed) & 0xFFFFFFFF
    h2 = (0x41C6CE57 ^ seed) & 0xFFFFFFFF
    for ch in s:
        c = ord(ch) & 0xFFFF
        h1 = _imul(h1 ^ c, 2654435761)
        h2 = _imul(h2 ^ c, 1597334677)
    h1 = _imul(h1 ^ (h1 >> 16), 2246822507)
    h1 = (h1 ^ _imul(h2 ^ (h2 >> 13), 3266489909)) & 0xFFFFFFFF
    h2 = _imul(h2 ^ (h2 >> 16), 2246822507)
    h2 = (h2 ^ _imul(h1 ^ (h1 >> 13), 3266489909)) & 0xFFFFFFFF
    return 4294967296 * (2097151 & h2) + (h1 & 0xFFFFFFFF)


def b62(n, length=10):
    x = abs(int(n))
    out = []
    for _ in range(length):
        out.append(B62[x % 62])
        x //= 62
    return "".join(reversed(out))


def token(secret, *parts):
    return b62(cyrb53(secret + "\x02" + "\x01".join(str(p) for p in parts)), 10)


def random_id(length=12):
    return "".join(secrets.choice(B62) for _ in range(length))


def random_seed():
    return os.urandom(16).hex()


def alnum(rng, n):
    return "".join(rng.choice(_ALNUM) for _ in range(n))


def prng(seed_str):
    r = random.Random(cyrb53(str(seed_str)))
    return r


def keyed_tag(secret, body, length=TAG_LEN, alphabet=_ALNUM):
    """Deterministic keyed tag (looks random in the given alphabet)."""
    r = prng(secret + "\x03tag\x03" + body)
    return "".join(r.choice(alphabet) for _ in range(length))


def verify_tag(secret, candidate):
    """Stateless verification of a sealed credential (any instance sharing the secret)."""
    if not isinstance(candidate, str) or not (12 <= len(candidate) <= 64):
        return False
    body, tag = candidate[:-TAG_LEN], candidate[-TAG_LEN:]
    return any(keyed_tag(secret, body, TAG_LEN, alpha) == tag for alpha in TAG_ALPHABETS)


def seal(secret, body, alphabet=_ALNUM):
    if not secret:
        return body
    return body + keyed_tag(secret, body, TAG_LEN, alphabet)
