// Seeded RNG (CLAUDE.md rule 4): mulberry32. The whole state is one uint32,
// so it serializes exactly (players.rngState) and the server can resume a
// sequence after a restart. Every game roll in core and server goes through
// this class.

const UINT32 = 0x1_0000_0000;

export class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Current internal state (uint32); store it to resume the sequence. */
  getState(): number {
    return this.state;
  }

  setState(state: number): void {
    if (!Number.isInteger(state) || state < 0 || state >= UINT32) {
      throw new RangeError(`rng state must be a uint32, got ${state}`);
    }
    this.state = state;
  }

  /** Next uint32. */
  nextUint32(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** Uniform float in [0, 1). */
  float(): number {
    return this.nextUint32() / UINT32;
  }

  /** Uniform float in [a, b). */
  floatRange(a: number, b: number): number {
    return a + (b - a) * this.float();
  }

  /** Uniform integer in [a, b] (inclusive). */
  int(a: number, b: number): number {
    if (!Number.isInteger(a) || !Number.isInteger(b)) {
      throw new RangeError(`int bounds must be integers, got ${a}, ${b}`);
    }
    if (b < a) [a, b] = [b, a];
    return a + Math.floor(this.float() * (b - a + 1));
  }

  /** True with probability p; p <= 0 never, p >= 1 always (no draw consumed then). */
  chance(p: number): boolean {
    if (p <= 0) return false;
    if (p >= 1) return true;
    return this.float() < p;
  }

  /** Uniform element, or undefined for an empty list. */
  pick<T>(items: readonly T[]): T | undefined {
    if (items.length === 0) return undefined;
    return items[Math.floor(this.float() * items.length)];
  }

  /**
   * Index chosen with probability weight / total. Negative weights count as 0.
   * Returns -1 when no weight is positive.
   */
  weightedIndex(weights: readonly number[]): number {
    let total = 0;
    for (const w of weights) total += Math.max(w, 0);
    if (total <= 0) return -1;
    let r = this.float() * total;
    let lastPositive = -1;
    for (let i = 0; i < weights.length; i++) {
      const w = Math.max(weights[i] ?? 0, 0);
      if (w <= 0) continue;
      lastPositive = i;
      if (r < w) return i;
      r -= w;
    }
    return lastPositive; // floating-point remainder
  }

  /** Element chosen by weight(item); undefined when nothing has positive weight. */
  weighted<T>(items: readonly T[], weight: (item: T) => number): T | undefined {
    const i = this.weightedIndex(items.map(weight));
    return i < 0 ? undefined : items[i];
  }
}
