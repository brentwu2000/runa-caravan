// M13 health checks and graceful shutdown: /healthz and /readyz need no token, are not rate
// limited or logged; readiness fails while draining; shutdown closes WebSockets with 1001,
// lets an in-flight request finish, waits for a running job pass (its Redis lock released)
// and closes the clients.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { gracefulShutdown } from '../../src/shutdown.js';
import { createTestApp, guest, WsClient, type TestApp } from './helpers.js';

const apps: TestApp[] = [];
afterAll(async () => {
  for (const a of apps) await a.close().catch(() => undefined);
});

describe('health routes', () => {
  it('liveness and readiness without auth, rate limit or request logs', async () => {
    const lines: string[] = [];
    const t = await createTestApp({
      logger: { level: 'info', stream: { write: (m: string) => lines.push(m) } },
    });
    apps.push(t);
    for (let i = 0; i < 150; i++) {
      const r = await t.app.inject({ method: 'GET', url: '/healthz' });
      expect(r.statusCode).toBe(200);
    }
    const ready = await t.app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ok', db: 'ok', redis: 'ok' });
    expect(lines.filter((l) => l.includes('/healthz') || l.includes('/readyz'))).toEqual([]);

    t.app.rune.lifecycle.draining = true;
    const draining = await t.app.inject({ method: 'GET', url: '/readyz' });
    expect(draining.statusCode).toBe(503);
    expect(draining.json()).toEqual({ status: 'draining' });
    t.app.rune.lifecycle.draining = false;
  });

  it('readiness fails when Redis is down', async () => {
    const t = await createTestApp();
    apps.push(t);
    t.redis.disconnect();
    const r = await t.app.inject({ method: 'GET', url: '/readyz' });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toMatchObject({ status: 'unavailable', db: 'ok', redis: 'fail' });
  });
});

describe('graceful shutdown', () => {
  it('closes sockets with 1001, finishes in-flight work and releases job locks', async () => {
    const t = await createTestApp();
    await t.app.listen({ host: '127.0.0.1', port: 0 });
    const s = await guest(t);
    const ws = await WsClient.connect(t, s);
    const closed = new Promise<number>((resolve) => ws.ws.once('close', (code) => resolve(code)));

    // a job pass in flight: a slow market expiry tick holding its lock
    const job = t.app.rune.marketExpiry;
    const lockKey = `${t.app.rune.keyPrefix}job:market-expiry`;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const original = t.app.rune.market.dueListings.bind(t.app.rune.market);
    t.app.rune.market.dueListings = async (limit?: number) => {
      await gate;
      return original(limit);
    };
    job.start();
    await new Promise((r) => setTimeout(r, 50));
    expect(await t.redis.get(lockKey)).not.toBeNull();

    // an in-flight request, held inside its handler (rate limiter) until released
    let reached: () => void = () => undefined;
    const atHandler = new Promise<void>((r) => (reached = r));
    let releaseReq: () => void = () => undefined;
    const reqGate = new Promise<void>((r) => (releaseReq = r));
    const limiter = t.app.rune.rateLimiter;
    const hit = limiter.hit.bind(limiter);
    limiter.hit = async (rule, subject) => {
      reached();
      await reqGate;
      return hit(rule, subject);
    };
    const addr = t.app.server.address();
    if (addr === null || typeof addr === 'string') throw new Error('not listening');
    const token = await t.app.rune.signer.signAccess(s.accountId);
    t.clock.advance(60);
    const inflight = fetch(`http://127.0.0.1:${addr.port}/v1/idle/settle`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': randomUUID() },
    });
    await atHandler;
    let resources = false;
    const done = gracefulShutdown({
      app: t.app,
      closeResources: async () => {
        resources = true;
        await t.db.$disconnect();
        await t.redis.quit();
      },
      drainDelayMs: 0,
      timeoutMs: 10_000,
      log: { info: () => undefined, error: () => undefined },
    });
    expect(await closed).toBe(1001);
    expect(t.app.rune.lifecycle.draining).toBe(true);
    releaseReq();
    expect((await inflight).status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(resources).toBe(false); // still waiting for the job pass
    release();
    expect(await done).toBe('clean');
    expect(resources).toBe(true);
    // the lock was released by the job (checked on a fresh connection)
    const { Redis } = await import('ioredis');
    const { testEnv } = await import('./env.js');
    const r2 = new Redis(testEnv().redisUrl);
    expect(await r2.get(lockKey)).toBeNull();
    r2.disconnect();
  });

  it('reports a timeout when a job never finishes', async () => {
    const t = await createTestApp();
    apps.push(t);
    t.app.rune.market.dueListings = () => new Promise(() => undefined);
    t.app.rune.marketExpiry.start();
    const r = await gracefulShutdown({
      app: t.app,
      closeResources: async () => undefined,
      drainDelayMs: 0,
      timeoutMs: 1000,
      log: { info: () => undefined, error: () => undefined },
    });
    expect(r).toBe('timeout');
  });
});
