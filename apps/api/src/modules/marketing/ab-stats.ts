/**
 * Statistics for A/B tests. Method: a one-sided two-proportion z-test with a pooled standard error.
 * "Confidence" is P(Z < z), the probability the leader's true rate really is above the runner-up's (so 97% leaves about a 1-in-33 chance
 * that a gap this big is luck). With more than two versions the leader is compared with the runner-up, which is conservative.
 * Intervals are 95% Wilson score intervals, which stay sensible at small counts and near 0%.
 */
export type VariantCount = { id: string; label: string; n: number; x: number };

/** Standard normal CDF (Abramowitz and Stegun 7.1.26, error below 1.5e-7). */
export function normCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Wilson score interval for x successes out of n: [rate, low, high], all 0 when n is 0. */
export function wilson(x: number, n: number, z = 1.96): [number, number, number] {
  if (n <= 0) return [0, 0, 0];
  const p = x / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [p, Math.max(0, c - h), Math.min(1, c + h)];
}

/** Probability that rate A beats rate B (one-sided, pooled two-proportion z-test); 0.5 when there is nothing to tell them apart. */
export function probabilityToBeat(xa: number, na: number, xb: number, nb: number): number {
  if (na <= 0 || nb <= 0) return 0.5;
  const pa = xa / na;
  const pb = xb / nb;
  const pool = (xa + xb) / (na + nb);
  const se = Math.sqrt(pool * (1 - pool) * (1 / na + 1 / nb));
  if (se === 0) return pa === pb ? 0.5 : pa > pb ? 1 : 0;
  return normCdf((pa - pb) / se);
}

export type Verdict = {
  leaderId: string | null;
  runnerUpId: string | null;
  /** Probability the leader is genuinely ahead, 0-1. */
  confidence: number;
  /** Leader minus runner-up, in percentage points. */
  upliftPts: number;
  /** True only when confidence reaches the threshold and both sides have data. */
  significant: boolean;
};

/** Ranks versions by rate (ties keep label order) and tests the best against the second best. */
export function verdict(vs: VariantCount[], threshold: number): Verdict {
  const ranked = [...vs].sort((a, b) => (b.n ? b.x / b.n : 0) - (a.n ? a.x / a.n : 0) || a.label.localeCompare(b.label));
  const lead = ranked[0];
  const next = ranked[1];
  if (!lead || !next || lead.n === 0 || next.n === 0) return { leaderId: lead?.id ?? null, runnerUpId: next?.id ?? null, confidence: 0, upliftPts: 0, significant: false };
  const confidence = probabilityToBeat(lead.x, lead.n, next.x, next.n);
  const upliftPts = (lead.x / lead.n - next.x / next.n) * 100;
  return { leaderId: lead.id, runnerUpId: next.id, confidence, upliftPts, significant: upliftPts > 0 && confidence * 100 >= threshold };
}
