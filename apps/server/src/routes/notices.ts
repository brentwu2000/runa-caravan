// POST /v1/notices/ack: acknowledge notices listed in GET /v1/me (services/notices.ts).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { route } from '../http.js';
import { ackNotices, NOTICE_LIST_MAX } from '../services/notices.js';
import { Uuid } from './common.schema.js';

export const AckBody = z.strictObject({
  ids: z
    .array(Uuid)
    .min(1)
    .max(NOTICE_LIST_MAX * 5),
});
export const AckResponse = z.strictObject({ acked: z.number().int() });

export function noticeRoutes(app: FastifyInstance, ctx: AppContext): void {
  route(app, ctx, {
    method: 'POST',
    url: '/v1/notices/ack',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    body: AckBody,
    response: AckResponse,
    handler: ({ accountId, body, idem }) =>
      ctx.db.$transaction(async (tx) => {
        const r = { acked: await ackNotices(tx, accountId, body.ids, ctx.now()) };
        await idem?.storeInTx(tx, 200, r);
        return r;
      }),
  });
}
