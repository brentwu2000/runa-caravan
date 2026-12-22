// GET /v1/chat/history?channel=world|guild|system (guild: the caller's guild) and POST /v1/chat/report (GDD 15.5). Sending
// is WS `chat.send` (routes/ws.ts).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { validationError } from '../errors.js';
import { route } from '../http.js';
import { CHANNELS } from '../services/chat.js';

export const ChatMessageDto = z.strictObject({
  id: z.uuid(),
  channel: z.enum(CHANNELS),
  senderId: z.uuid().nullable(),
  senderName: z.string().nullable(),
  text: z.string(),
  at: z.number().int(),
  kind: z.string().optional(),
});

const HistoryQuery = z.strictObject({ channel: z.enum(CHANNELS).default('world') });

export function chatRoutes(app: FastifyInstance, ctx: AppContext): void {
  route(app, ctx, {
    method: 'GET',
    url: '/v1/chat/history',
    auth: true,
    rateLimit: { max: 30, windowSec: 60 },
    response: z.strictObject({ channel: z.enum(CHANNELS), messages: z.array(ChatMessageDto) }),
    handler: async ({ req, accountId }) => {
      const q = HistoryQuery.safeParse(req.query ?? {});
      if (!q.success) throw validationError(q.error.issues);
      return {
        channel: q.data.channel,
        messages: await ctx.chat.history(q.data.channel, accountId),
      };
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/chat/report',
    auth: true,
    rateLimit: { max: ctx.data.online.chat.reportsPerDay, windowSec: 86400 },
    body: z.strictObject({ messageId: z.uuid(), reason: z.string().max(200).optional() }),
    response: z.strictObject({ reported: z.boolean(), alreadyReported: z.boolean() }),
    handler: ({ accountId, body }) => ctx.chat.report(accountId, body.messageId, body.reason),
  });
}
