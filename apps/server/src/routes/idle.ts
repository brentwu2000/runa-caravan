// POST /v1/idle/settle (GDD 11.2) and POST /v1/idle/map.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { withPlayerLocked } from '../db/tx.js';
import { route } from '../http.js';
import { changeMap, settleIdle, type IdleDeps } from '../services/idle.js';
import { loadIdleState } from '../services/player.js';
import { toItemDto } from './common.schema.js';
import { MapBody, MapResponse, SettleBody, SettleResponse } from './idle.schema.js';

export function idleRoutes(app: FastifyInstance, ctx: AppContext): void {
  const deps: IdleDeps = {
    data: ctx.data,
    dataVersion: ctx.dataVersion,
    efficiency: ctx.efficiency,
  };

  /** Warm the efficiency cache for the account's current loadout (merged within 3 s). */
  const warm = (accountId: string): void => {
    ctx.efficiency.schedule(accountId, async () => {
      const p = await ctx.db.player.findUnique({ where: { accountId } });
      if (p === null) return null;
      const st = await loadIdleState(ctx.db, ctx.data, accountId);
      return { party: st.party, mapId: p.mapId };
    });
  };

  route(app, ctx, {
    method: 'POST',
    url: '/v1/idle/settle',
    auth: true,
    // The 10 s minimum interval is enforced from lastSettledAt in the transaction; this
    // only caps request floods.
    rateLimit: { max: 12, windowSec: 60 },
    body: SettleBody,
    response: SettleResponse,
    handler: async ({ accountId, idem }) => {
      const out = await withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = await settleIdle(deps, tx, accountId, player, ctx.now());
        const created = r.created.map(toItemDto);
        const body = SettleResponse.parse({
          summary: { ...r.result.summary, drops: created },
          script: r.result.script,
          state: {
            ...r.player,
            party: r.party,
            newItems: created,
            destroyedItemIds: r.destroyedIds,
            cards: r.changedCards,
            bagCount: r.bagCount,
          },
        });
        await idem?.storeInTx(tx, 200, body);
        return { body, loadoutChanged: r.loadoutChanged };
      });
      if (out.loadoutChanged) warm(accountId);
      return out.body;
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/idle/map',
    auth: true,
    rateLimit: { max: 30, windowSec: 60 },
    body: MapBody,
    response: MapResponse,
    handler: async ({ accountId, body, idem }) => {
      const out = await withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = await changeMap(deps, tx, accountId, player, body.mapId, ctx.now());
        const res = MapResponse.parse({ mapId: r.mapId, stateVersion: r.stateVersion });
        await idem?.storeInTx(tx, 200, res);
        return { res, changed: r.changed };
      });
      if (out.changed) warm(accountId);
      return out.res;
    },
  });
}
