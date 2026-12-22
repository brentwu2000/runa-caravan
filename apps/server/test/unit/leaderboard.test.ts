import { describe, expect, it } from 'vitest';
import { parseInterval } from '../../src/config.js';
import { isoWeek } from '../../src/services/leaderboard.js';

describe('isoWeek (weekly reset, Asia/Taipei)', () => {
  it('uses ISO weeks in UTC+8', () => {
    // 2027-01-01 is a Friday in ISO week 2026-W53
    expect(isoWeek(Date.UTC(2027, 0, 1, 12), 8)).toBe('2026-W53');
    // Monday 2027-01-04 00:00 Taipei = Sunday 16:00 UTC
    expect(isoWeek(Date.UTC(2027, 0, 3, 15, 59, 59), 8)).toBe('2026-W53');
    expect(isoWeek(Date.UTC(2027, 0, 3, 16), 8)).toBe('2027-W01');
    expect(isoWeek(Date.UTC(2026, 11, 28, 16), 8)).toBe('2026-W53');
    expect(isoWeek(Date.UTC(2025, 11, 29, 0), 0)).toBe('2026-W01');
  });
});

describe('MVP_INTERVAL_MIN', () => {
  it('parses "a-b" and "a"', () => {
    expect(parseInterval('60-180')).toEqual([60, 180]);
    expect(parseInterval(' 30 ')).toEqual([30, 30]);
    expect(parseInterval('40-20')).toBeNull();
    expect(parseInterval('0')).toBeNull();
    expect(parseInterval('x')).toBeNull();
  });
});
