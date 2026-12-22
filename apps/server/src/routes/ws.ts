// WebSocket endpoint GET /v1/ws (ARCHITECTURE 4). Auth on connect with the access token
// (`Authorization: Bearer <token>` or `?access_token=<token>`); 401 before the upgrade.
// Envelope both ways: { "type": ..., "data": ... }. Client -> server: `ping`, `chat.send`.
// Heartbeat: protocol ping frames every hub.heartbeatMs; a socket without a pong (or any
// message) by the next beat is closed. Writes other than chat go through REST.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { AppError } from '../errors.js';
import { errorResponse } from '../http.js';

const ClientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping'), data: z.unknown().optional() }),
  z.object({
    type: z.literal('chat.send'),
    data: z.object({
      channel: z.string().max(16),
      text: z.string().max(2000),
      /** Echoed in chat.ack / error so the client can match its pending message. */
      clientId: z.string().max(64).optional(),
    }),
  }),
]);

const accounts = new WeakMap<FastifyRequest, string>();

function tokenOf(req: FastifyRequest): string {
  const h = req.headers.authorization;
  if (typeof h === 'string' && h.startsWith('Bearer ')) return h.slice(7).trim();
  const q = req.query as Record<string, unknown> | undefined;
  const t = q?.['access_token'];
  if (typeof t === 'string' && t !== '') return t;
  throw new AppError(401, 'UNAUTHORIZED', 'missing access token');
}

export function wsRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.route({
    method: 'GET',
    url: '/v1/ws',
    preValidation: async (req, reply) => {
      try {
        const id = await ctx.signer.verifyAccess(tokenOf(req));
        const exists = await ctx.db.account.findUnique({ where: { id }, select: { id: true } });
        if (exists === null) throw new AppError(401, 'UNAUTHORIZED', 'unknown account');
        accounts.set(req, id);
      } catch (e) {
        const r = errorResponse(e, req);
        return reply.code(r.status).headers(r.headers).send(r.body);
      }
    },
    handler: (_req, reply) =>
      reply.code(426).send({ error: { code: 'UPGRADE_REQUIRED', message: 'websocket only' } }),
    wsHandler: (socket: WebSocket, req: FastifyRequest) => {
      const accountId = accounts.get(req) ?? '';
      const hub = ctx.hub;
      hub.add(accountId, socket);
      socket.on('message', (raw: Buffer) => {
        hub.touch(socket);
        let parsed: z.infer<typeof ClientMessage>;
        try {
          const r = ClientMessage.safeParse(JSON.parse(raw.toString('utf8')));
          if (!r.success)
            throw new AppError(400, 'WS_MESSAGE_INVALID', 'unknown or malformed message');
          parsed = r.data;
        } catch (e) {
          const er =
            e instanceof AppError ? e : new AppError(400, 'WS_MESSAGE_INVALID', 'invalid JSON');
          hub.send(socket, { type: 'error', data: { ...er.body().error, replyTo: null } });
          return;
        }
        if (parsed.type === 'ping') {
          hub.send(socket, { type: 'pong', data: { serverTime: ctx.now() } });
          return;
        }
        const { channel, text, clientId } = parsed.data;
        ctx.chat
          .send(accountId, channel, text)
          .then((msg) =>
            hub.send(socket, {
              type: 'chat.ack',
              data: { clientId: clientId ?? null, id: msg.id, at: msg.at },
            }),
          )
          .catch((e: unknown) => {
            const er = errorResponse(e, req);
            hub.send(socket, {
              type: 'error',
              data: {
                ...er.body.error,
                replyTo: 'chat.send',
                clientId: clientId ?? null,
                ...(er.headers['retry-after'] === undefined
                  ? {}
                  : { retryAfterSec: Number(er.headers['retry-after']) }),
              },
            });
          });
      });
      hub.send(socket, {
        type: 'hello',
        data: {
          accountId,
          serverTime: ctx.now(),
          heartbeatSec: Math.round(hub.heartbeatMs / 1000),
        },
      });
    },
  });
}
