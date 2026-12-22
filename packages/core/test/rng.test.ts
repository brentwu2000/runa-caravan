import { describe, expect, it } from 'vitest';
import { Rng } from '../src/rng.js';

function seq(r: Rng, n: number): number[] {
  return Array.from({ length: n }, () => r.nextUint32());
}

describe('Rng (mulberry32)', () => {
  it('matches the reference mulberry32 sequence', () => {
    // Reference values of the canonical mulberry32 (Tommy Ettinger) for seed 1.
    const r = new Rng(1);
    expect(seq(r, 3)).toEqual([2_693_262_067, 11_749_833, 2_265_367_787]);
  });

  it('same seed gives the same sequence', () => {
    expect(seq(new Rng(42), 100)).toEqual(seq(new Rng(42), 100));
    expect(seq(new Rng(42), 10)).not.toEqual(seq(new Rng(43), 10));
  });

  it('continues identically after getState / setState', () => {
    const a = new Rng(7);
    seq(a, 37);
    const saved = a.getState();
    const expected = seq(a, 50);
    const b = new Rng(999);
    b.setState(saved);
    expect(seq(b, 50)).toEqual(expected);
    expect(JSON.parse(JSON.stringify({ s: saved })).s).toBe(saved);
  });

  it('rejects invalid states', () => {
    const r = new Rng(1);
    expect(() => r.setState(-1)).toThrow();
    expect(() => r.setState(2 ** 32)).toThrow();
    expect(() => r.setState(1.5)).toThrow();
  });

  it('float is in [0, 1) and int is inclusive', () => {
    const r = new Rng(3);
    const seen = new Set<number>();
    for (let i = 0; i < 10_000; i++) {
      const f = r.float();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      seen.add(r.int(1, 6));
    }
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.int(5, 5)).toBe(5);
  });

  it('chance edges consume no draw', () => {
    const a = new Rng(9);
    const b = new Rng(9);
    expect(a.chance(0)).toBe(false);
    expect(a.chance(1)).toBe(true);
    expect(a.getState()).toBe(b.getState());
  });

  it('pick handles empty lists', () => {
    const r = new Rng(1);
    expect(r.pick([])).toBeUndefined();
    expect(['a', 'b']).toContain(r.pick(['a', 'b']));
  });

  it('weighted error < 1% over 100k draws', () => {
    const r = new Rng(2024);
    const weights = [50, 30, 15, 5];
    const counts = new Map<number, number>();
    const n = 100_000;
    for (let i = 0; i < n; i++) {
      const k = r.weightedIndex(weights);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    weights.forEach((w, i) => {
      const expected = w / 100;
      const got = (counts.get(i) ?? 0) / n;
      expect(Math.abs(got - expected)).toBeLessThan(0.01);
    });
  });

  it('weighted ignores non-positive weights', () => {
    const r = new Rng(5);
    expect(r.weightedIndex([0, -1, 0])).toBe(-1);
    for (let i = 0; i < 100; i++) expect(r.weightedIndex([0, 3, -2])).toBe(1);
    const items = [
      { id: 'a', w: 0 },
      { id: 'b', w: 1 },
    ];
    expect(r.weighted(items, (x) => x.w)?.id).toBe('b');
    expect(r.weighted([{ w: 0 }], (x) => x.w)).toBeUndefined();
  });
});
