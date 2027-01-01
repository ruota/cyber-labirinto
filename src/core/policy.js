// Escalation policy: pass -> monitor -> tarpit -> block (with exponential backoff).
// Pure function over the rolling record, so it is trivial to test and reason about.

export function decide({ rec, now, cfg }) {
  const t = cfg.thresholds;

  if (cfg.mode === 'off') return { action: 'pass', shadow: false };

  const shadow = cfg.mode === 'monitor';
  let action;
  let wouldBe = null;

  if (rec.blockedUntil && rec.blockedUntil > now) {
    action = 'block';
    if (shadow) {
      wouldBe = 'block';
      action = 'pass';
    }
  } else if (rec.score >= t.block) {
    if (shadow) {
      wouldBe = 'block';
      action = 'monitor';
    } else {
      rec.offenses = (rec.offenses || 0) + 1;
      const duration = Math.min(t.blockBaseMs * 2 ** (rec.offenses - 1), t.blockMaxMs);
      rec.blockedUntil = now + duration;
      action = 'block';
    }
  } else if (rec.score >= t.tarpit) {
    action = 'tarpit';
    if (shadow) {
      wouldBe = 'tarpit';
      action = 'monitor';
    }
  } else if (rec.score >= t.suspect) {
    action = 'monitor';
    if (shadow) wouldBe = 'monitor';
  } else {
    action = 'pass';
  }

  if (action === 'block' && !shadow) {
    return {
      action,
      shadow,
      blockUntil: rec.blockedUntil,
      retryAfterSec: Math.max(1, Math.ceil((rec.blockedUntil - now) / 1000)),
      offense: rec.offenses || 1,
    };
  }
  return { action, shadow, wouldBe: wouldBe || undefined };
}
