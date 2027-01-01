"""Portable hashing/PRNG helpers. Everything a client can see is generated from
OS entropy (secrets / os.urandom), so content is random and unpredictable."""
import os
import random
import secrets

B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
_ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"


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
