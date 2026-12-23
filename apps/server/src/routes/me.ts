// GET /v1/me: the full player state (party, equipment, bag, card collection, settings).
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { AppError } from '../errors.js';
import { route } from '../http.js';
import { nameState } from '../services/displayName.js';
import { muteState } from '../services/chat.js';
import { characterDto } from '../services/idle.js';
import { pendingNotices } from '../services/notices.js';
import { respecStatus } from '../services/party.js';
import { jsonCounts, jsonStrings, loadIdleState } from '../services/player.js';
import { toItemDto } from './common.schema.js';
import { MeResponse } from './me.schema.js';

function nameFields(
  data: AppContext['data'],
  displayName: string,
  changedAt: Date | null,
): { nameChangedAt: number | null; nextNameChangeAt: number } {
  const st = nameState(data, displayName, changedAt);
  return { nameChangedAt: st.nameChangedAt, nextNameChangeAt: st.nextChangeAt };
}

export function meRoutes(app: FastifyInstance, ctx: AppContext): void {
  route(app, ctx, {
    method: 'GET',
    url: '/v1/me',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    response: MeResponse,
    handler: async ({ accountId }) => {
      // One snapshot: repeatable read so the player row and the items agree.
      return ctx.db.$transaction(
        async (tx) => {
          const account = await tx.account.findUnique({
            where: { id: accountId },
            include: { player: true },
          });
          const p = account?.player;
          if (account === null || p === null || p === undefined) {
            throw new AppError(404, 'PLAYER_NOT_FOUND', 'player not found');
          }
          const st = await loadIdleState(tx, ctx.data, accountId);
          return {
            serverTime: ctx.now(),
            dataVersion: ctx.dataVersion,
            account: {
              id: account.id,
              displayName: account.displayName,
              ...nameFields(ctx.data, account.displayName, account.nameChangedAt),
              chatMute: await muteState(tx, accountId, account.chatMutedUntil, ctx.now()),
            },
            player: {
              level: p.level,
              gold: Number(p.gold),
              mapId: p.mapId,
              unlockedMaps: jsonStrings(p.unlockedMaps),
              lastSettledAt: p.lastSettledAt.getTime(),
              stateVersion: p.stateVersion,
              legendaryPity: p.legendaryPity,
              bagCapacity: p.bagCapacity,
              filterRules: Array.isArray(p.filterRules) ? p.filterRules : [],
              materials: jsonCounts(p.materials),
              runes: jsonCounts(p.runes),
              autoBuild: p.autoBuild,
              mvpAutoGo: p.mvpAutoGo,
              respec: respecStatus(
                ctx.data,
                p,
                st.party.map((c, i) => ({ id: st.characterIds[i] ?? '', level: c.level })),
                ctx.now(),
              ),
            },
            party: st.party.map((ch, i) => ({
              ...characterDto(ctx.data, st.characterIds[i] ?? '', i, ch),
              equipment: st.equipped
                .filter((e) => e.characterId === st.characterIds[i])
                .map((r) => toItemDto(ctx.data, r)),
            })),
            bag: st.bag.map((r) => toItemDto(ctx.data, r)),
            cards: st.cards,
            notices: await pendingNotices(tx, accountId),
          };
        },
        { isolationLevel: 'RepeatableRead' },
      );
    },
  });
}
