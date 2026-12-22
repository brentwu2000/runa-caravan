// Route definition helper: auth -> rate limit -> zod validation -> Idempotency-Key ->
// handler -> zod response check. Errors use the unified format (errors.ts).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { AppContext } from './context.js';
import { AppError, validationError, type ErrorBody } from './errors.js';
import {
  IDEMPOTENCY_HEADER,
  Idempotency,
  type IdempotencyHandle,
} from './middleware/idempotency.js';
import type { RateRule } from './middleware/rateLimit.js';

export interface HandlerCtx<B, P> {
  req: FastifyRequest;
  /** '' on unauthenticated routes. */
  accountId: string;
  body: B;
  params: P;
  /** Present on write routes: store the response inside the write transaction. */
  idem: IdempotencyHandle | undefined;
}

export interface RouteDef<B, P, R> {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  auth: boolean;
  rateLimit?: Omit<RateRule, 'name'>;
  /** Requires Idempotency-Key (default: authenticated non-GET routes). */
  idempotent?: boolean;
  body?: z.ZodType<B>;
  params?: z.ZodType<P>;
  response: z.ZodType<R>;
  handler: (ctx: HandlerCtx<B, P>) => Promise<R>;
}

export function errorResponse(
  e: unknown,
  req: FastifyRequest,
): { status: number; body: ErrorBody; headers: Record<string, string> } {
  if (e instanceof AppError) return { status: e.status, body: e.body(), headers: { ...e.headers } };
  const fe = e as { statusCode?: unknown; code?: unknown; message?: unknown };
  const sc = typeof fe.statusCode === 'number' ? fe.statusCode : 500;
  if (sc >= 400 && sc < 500) {
    const code =
      sc === 413
        ? 'PAYLOAD_TOO_LARGE'
        : sc === 415
          ? 'UNSUPPORTED_MEDIA_TYPE'
          : sc === 404
            ? 'NOT_FOUND'
            : 'BAD_REQUEST';
    const message = typeof fe.message === 'string' ? fe.message : 'bad request';
    return { status: sc, body: { error: { code, message } }, headers: {} };
  }
  req.log.error({ err: e }, 'unhandled error');
  return {
    status: 500,
    body: { error: { code: 'INTERNAL_ERROR', message: 'internal error' } },
    headers: {},
  };
}

function parse<T>(schema: z.ZodType<T> | undefined, value: unknown): T {
  if (schema === undefined) return undefined as T;
  const r = schema.safeParse(value);
  if (!r.success) throw validationError(r.error.issues);
  return r.data;
}

function bearer(req: FastifyRequest): string {
  const h = req.headers.authorization;
  if (typeof h !== 'string' || !h.startsWith('Bearer ')) {
    throw new AppError(401, 'UNAUTHORIZED', 'missing bearer token');
  }
  return h.slice('Bearer '.length).trim();
}

export function route<B, P, R>(
  app: FastifyInstance,
  ctx: AppContext,
  def: RouteDef<B, P, R>,
): void {
  const routeName = `${def.method} ${def.url}`;
  const idempotent = def.idempotent ?? (def.auth && def.method !== 'GET');
  app.route({
    method: def.method,
    url: def.url,
    handler: async (req: FastifyRequest, reply: FastifyReply) => {
      let accountId = '';
      if (def.auth) {
        accountId = await ctx.signer.verifyAccess(bearer(req));
        // a valid signature for a deleted account is still unauthorized (not a 500 later)
        const exists = await ctx.db.account.findUnique({
          where: { id: accountId },
          select: { id: true },
        });
        if (exists === null) throw new AppError(401, 'UNAUTHORIZED', 'unknown account');
        req.log = req.log.child({ accountId });
        reply.log = req.log; // the "request completed" line logs through reply.log
      }
      if (def.rateLimit !== undefined) {
        const by = def.rateLimit.by ?? (def.auth ? 'account' : 'ip');
        await ctx.rateLimiter.hit(
          { ...def.rateLimit, name: routeName },
          by === 'ip' ? req.ip : accountId,
        );
      }
      const params = parse(def.params, req.params);
      const body = parse(def.body, req.body);

      let idem: IdempotencyHandle | undefined;
      if (idempotent) {
        const key = req.headers[IDEMPOTENCY_HEADER];
        const claim = await ctx.idempotency.begin(
          accountId,
          typeof key === 'string' ? key : undefined,
          routeName,
          Idempotency.requestHash(routeName + JSON.stringify(req.params ?? null), req.body),
        );
        if ('replay' in claim) {
          return reply
            .code(claim.replay.status)
            .header('idempotent-replayed', 'true')
            .send(claim.replay.body);
        }
        idem = claim.handle;
      }

      let status = 200;
      let out: unknown;
      let headers: Record<string, string> = {};
      try {
        const result = await def.handler({ req, accountId, body, params, idem });
        out = def.response.parse(result);
      } catch (e) {
        const er = errorResponse(e, req);
        status = er.status;
        out = er.body;
        headers = er.headers;
      }
      if (idem !== undefined) await idem.finish(status, out);
      return reply.code(status).headers(headers).send(out);
    },
  });
}
