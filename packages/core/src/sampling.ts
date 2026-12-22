// Random variates for the statistical settlement (GDD 11.2): normal, Poisson and binomial
// counts drawn from the caller's Rng, so a settle is reproducible from players.rngState.
//
// - normal: Box–Muller (one pair per call; the second value is discarded so the draw count
//   per call is fixed, which keeps sequences easy to reason about).
// - poisson: mean < 10 -> inversion by sequential search (exact); mean >= 10 -> PTRS,
//   Hörmann (1993) "The transformed rejection method for generating Poisson random
//   variables" (exact, O(1) expected draws for any mean, so 12 h × thousands of kills/min
//   stays cheap).
// - binomial: n·min(p, 1−p) < 30 -> inversion (exact); otherwise the normal approximation
//   N(np, np(1−p)) rounded and clamped to [0, n]. With variance >= ~30 the approximation
//   error of a count is well below one standard deviation; it is only used for bulk
//   common / magic / card / material counts of very long settlements.
import type { Rng } from './rng.js';

/** Standard normal deviate (Box–Muller). */
export function normal(rng: Rng): number {
  const u1 = 1 - rng.float(); // (0, 1]
  const u2 = rng.float();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

const LOG_FACT_TABLE: number[] = [0];
for (let k = 1; k < 32; k++) LOG_FACT_TABLE.push((LOG_FACT_TABLE[k - 1] ?? 0) + Math.log(k));

/** ln(k!) (table below 32, Stirling series above: error < 1e-12). */
export function logFactorial(k: number): number {
  const t = LOG_FACT_TABLE[k];
  if (t !== undefined) return t;
  const x = k + 1;
  return (
    (x - 0.5) * Math.log(x) -
    x +
    0.5 * Math.log(2 * Math.PI) +
    1 / (12 * x) -
    1 / (360 * x * x * x) +
    1 / (1260 * x ** 5)
  );
}

const PTRS_MIN_MEAN = 10;

/** Poisson(mean) count; mean <= 0 (or not finite) gives 0. */
export function poisson(rng: Rng, mean: number): number {
  if (!(mean > 0) || !Number.isFinite(mean)) return 0;
  if (mean < PTRS_MIN_MEAN) {
    // inversion: walk the cdf from k = 0
    let k = 0;
    let p = Math.exp(-mean);
    let cdf = p;
    const u = rng.float();
    while (u > cdf && k < 1000) {
      k += 1;
      p *= mean / k;
      cdf += p;
    }
    return k;
  }
  const slam = Math.sqrt(mean);
  const logLam = Math.log(mean);
  const b = 0.931 + 2.53 * slam;
  const a = -0.059 + 0.02483 * b;
  const invAlpha = 1.1239 + 1.1328 / (b - 3.4);
  const vr = 0.9277 - 3.6224 / (b - 2);
  for (;;) {
    const u = rng.float() - 0.5;
    const v = rng.float();
    const us = 0.5 - Math.abs(u);
    const k = Math.floor(((2 * a) / us + b) * u + mean + 0.43);
    if (us >= 0.07 && v <= vr) return k;
    if (k < 0 || (us < 0.013 && v > us)) continue;
    if (
      Math.log(v) + Math.log(invAlpha) - Math.log(a / (us * us) + b) <=
      -mean + k * logLam - logFactorial(k)
    ) {
      return k;
    }
  }
}

const BINOMIAL_EXACT_MAX_MEAN = 30;

/** Binomial(n, p) count; n <= 0 gives 0, p is clamped to [0, 1]. */
export function binomial(rng: Rng, n: number, p: number): number {
  const trials = Math.floor(n);
  if (trials <= 0 || !(p > 0)) return 0;
  if (p >= 1) return trials;
  if (p > 0.5) return trials - binomial(rng, trials, 1 - p);
  const mean = trials * p;
  if (mean < BINOMIAL_EXACT_MAX_MEAN) {
    // inversion from k = 0: P(0) = (1 − p)^n >= e^(−30 / (1 − p)) > 0
    const q = 1 - p;
    const r = p / q;
    let k = 0;
    let pk = Math.exp(trials * Math.log1p(-p));
    let cdf = pk;
    const u = rng.float();
    while (u > cdf && k < trials) {
      pk *= (r * (trials - k)) / (k + 1);
      k += 1;
      cdf += pk;
    }
    return k;
  }
  const sd = Math.sqrt(mean * (1 - p));
  return Math.min(trials, Math.max(0, Math.round(mean + sd * normal(rng))));
}
