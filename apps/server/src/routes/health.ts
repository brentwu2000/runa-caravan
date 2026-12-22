// Health checks (ROADMAP M13), outside /v1: no auth, no rate limit, no request logging.
//   GET /healthz  liveness: the process serves HTTP (no dependency checks, so a database
//                 outage does not make the orchestrator restart every instance).
//   GET /readyz   readiness: PostgreSQL and Redis answer within READY_TIMEOUT_MS and the
//                 server is not shutting down (503 otherwise, so a load balancer stops
//                 routing new players here while in-flight requests finish).
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';

export const READY_TIMEOUT_MS = 1000;

async function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function probe(fn: () => Promise<unknown>): Promise<'ok' | 'fail'> {
  try {
    await within(fn(), READY_TIMEOUT_MS);
    return 'ok';
  } catch {
    return 'fail';
  }
}

export function healthRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/healthz', { logLevel: 'silent' }, async () => ({ status: 'ok' }));

  app.get('/readyz', { logLevel: 'silent' }, async (_req, reply) => {
    if (ctx.lifecycle.draining) {
      return reply.code(503).send({ status: 'draining' });
    }
    const [db, redis] = await Promise.all([
      probe(() => ctx.db.$queryRaw`SELECT 1`),
      probe(() => ctx.redis.ping()),
    ]);
    const ok = db === 'ok' && redis === 'ok';
    return reply.code(ok ? 200 : 503).send({ status: ok ? 'ok' : 'unavailable', db, redis });
  });
}
