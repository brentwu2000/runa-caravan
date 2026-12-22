// Redis sliding-window rate limiter (ARCHITECTURE 6): one sorted set per (rule, subject)
// holding the timestamps of accepted requests inside the window.
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { AppError } from '../errors.js';

export interface RateRule {
  /** Rule name (usually the route), part of the Redis key. */
  name: string;
  max: number;
  windowSec: number;
  /** Subject: the account (default) or the client IP (unauthenticated routes). */
  by?: 'account' | 'ip';
}

// Atomic: trim, count, admit-or-reject. Returns {admitted(0|1), count, oldest ms}.
const SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= max then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return {0, count, tonumber(oldest[2] or now)}
end
redis.call('ZADD', key, now, ARGV[4])
redis.call('PEXPIRE', key, window)
return {1, count + 1, now}
`;

export class RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly now: () => number,
    private readonly prefix = 'rl',
  ) {}

  /** Counts one request; throws 429 RATE_LIMITED (with Retry-After) when over the limit. */
  async hit(rule: RateRule, subject: string): Promise<void> {
    const windowMs = rule.windowSec * 1000;
    const t = this.now();
    const res = (await this.redis.eval(
      SCRIPT,
      1,
      `${this.prefix}:${rule.name}:${subject}`,
      String(t),
      String(windowMs),
      String(rule.max),
      `${t}:${randomUUID()}`,
    )) as [number, number, number];
    if (res[0] === 1) return;
    const retrySec = Math.max(1, Math.ceil((res[2] + windowMs - t) / 1000));
    throw new AppError(429, 'RATE_LIMITED', 'too many requests', {
      'retry-after': String(retrySec),
    });
  }
}
