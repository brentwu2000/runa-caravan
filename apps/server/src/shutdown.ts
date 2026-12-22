// Graceful shutdown (ROADMAP M13), used by main.ts on SIGTERM / SIGINT:
//   1. /readyz answers 503 (load balancers stop sending new players), wait drainDelayMs;
//   2. stop job timers so no new pass starts;
//   3. app.close(): the listener stops accepting, WebSockets get 1001 "going away" (the
//      client reconnects elsewhere), in-flight HTTP requests finish;
//   4. wait for job passes in flight, which release their Redis locks in `finally`;
//   5. close PostgreSQL and Redis.
// Everything is bounded by timeoutMs; the result says whether it finished in time.
import type { FastifyInstance } from 'fastify';

export interface ShutdownOptions {
  app: FastifyInstance;
  /** Extra timers to cancel (daily cleanups). */
  stopTimers?: readonly (() => void)[];
  /** Closes the database and Redis clients (last step). */
  closeResources: () => Promise<void>;
  drainDelayMs: number;
  timeoutMs: number;
  log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function gracefulShutdown(o: ShutdownOptions): Promise<'clean' | 'timeout'> {
  const { app, log } = o;
  const ctx = app.rune;
  const jobs = [ctx.mvpScheduler, ctx.guildBossWeekly, ctx.marketExpiry, ctx.economyDaily];
  const steps = async (): Promise<void> => {
    ctx.lifecycle.draining = true;
    if (o.drainDelayMs > 0) await sleep(o.drainDelayMs);
    for (const j of jobs) j.stop();
    for (const stop of o.stopTimers ?? []) stop();
    await app.close();
    await Promise.all(jobs.map((j) => j.drain()));
    await o.closeResources();
  };
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), o.timeoutMs);
    timer.unref();
  });
  const started = Date.now();
  try {
    const r = await Promise.race([steps().then(() => 'clean' as const), timeout]);
    if (r === 'clean') log.info({ ms: Date.now() - started }, 'shutdown complete');
    else log.error({ timeoutMs: o.timeoutMs }, 'shutdown timed out');
    return r;
  } finally {
    clearTimeout(timer);
  }
}
