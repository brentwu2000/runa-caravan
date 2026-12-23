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
    await this.hitRefundable(rule, subject);
  }

  /**
   * Like hit(), and returns a function that takes this request's slot back (for work that
   * should only count when it succeeds). Admission stays atomic: concurrent requests
   * never exceed `max`; a refund frees the slot for a later one.
   */
  async hitRefundable(rule: RateRule, subject: string): Promise<() => Promise<void>> {
    const windowMs = rule.windowSec * 1000;
    const t = this.now();
    const key = `${this.prefix}:${rule.name}:${subject}`;
    const member = `${t}:${randomUUID()}`;
    const res = (await this.redis.eval(
      SCRIPT,
      1,
      key,
      String(t),
      String(windowMs),
      String(rule.max),
      member,
    )) as [number, number, number];
    if (res[0] === 1) {
      return async () => {
        await this.redis.zrem(key, member);
      };
    }
    const retrySec = Math.max(1, Math.ceil((res[2] + windowMs - t) / 1000));
    throw new AppError(429, 'RATE_LIMITED', 'too many requests', {
      'retry-after': String(retrySec),
    });
  }
}

/**
 * Rate-limit subject for a client address: IPv6 by its /64 prefix (one subscriber usually
 * holds a whole /64 and can rotate addresses inside it), IPv4 and IPv4-mapped as is.
 */
export function ipSubject(ip: string): string {
  if (!ip.includes(':') || /^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(ip)) return ip;
  const [head = '', tail] = ip.split('%')[0]?.split('::') ?? [''];
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => (g === '' ? '0' : g.toLowerCase().replace(/^0+(?=.)/, '')))
    .join(':')}::/64`;
}
