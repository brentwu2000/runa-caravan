// POST /v1/party/equip | stats | skills | class-change (ARCHITECTURE 3). Each write locks
// the players row, needs a settlement within the last 60 s (409 SETTLE_REQUIRED) so the new
// loadout only applies from now on, bumps stateVersion and re-warms the efficiency cache.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { withPlayerLocked } from '../db/tx.js';
import { route } from '../http.js';
import { changeClass, changeSkills, changeStats, equip, setAutoBuild } from '../services/party.js';
import {
  ClassChangeBody,
  ClassChangeResponse,
  EquipBody,
  PartyResponse,
  SkillsBody,
  SkillsResponse,
  StatsBody,
  StatsResponse,
} from './party.schema.js';
import { warmLoadout } from './warm.js';

export function partyRoutes(app: FastifyInstance, ctx: AppContext): void {
  route(app, ctx, {
    method: 'POST',
    url: '/v1/party/equip',
    auth: true,
    rateLimit: { max: 120, windowSec: 60 },
    body: EquipBody,
    response: PartyResponse,
    handler: async ({ accountId, body, idem }) => {
      const res = await withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = PartyResponse.parse(
          await equip(ctx.data, tx, accountId, player, body, ctx.now()),
        );
        await idem?.storeInTx(tx, 200, r);
        return r;
      });
      warmLoadout(ctx, accountId);
      return res;
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/party/stats',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    body: StatsBody,
    response: StatsResponse,
    handler: async ({ accountId, body, idem }) => {
      const res = await withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const now = ctx.now();
        const r = StatsResponse.parse(
          body.action === 'autoBuild'
            ? {
                ...(await setAutoBuild(tx, accountId, player, body.enabled, now)),
                gold: Number(player.gold),
              }
            : await changeStats(ctx.data, tx, accountId, player, body, now),
        );
        await idem?.storeInTx(tx, 200, r);
        return r;
      });
      if (body.action !== 'autoBuild') warmLoadout(ctx, accountId);
      return res;
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/party/skills',
    auth: true,
    rateLimit: { max: 120, windowSec: 60 },
    body: SkillsBody,
    response: SkillsResponse,
    handler: async ({ accountId, body, idem }) => {
      const res = await withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = SkillsResponse.parse(
          await changeSkills(ctx.data, tx, accountId, player, body, ctx.now()),
        );
        await idem?.storeInTx(tx, 200, r);
        return r;
      });
      warmLoadout(ctx, accountId);
      return res;
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/party/class-change',
    auth: true,
    rateLimit: { max: 10, windowSec: 60 },
    body: ClassChangeBody,
    response: ClassChangeResponse,
    handler: async ({ accountId, body, idem }) => {
      const res = await withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = ClassChangeResponse.parse(
          await changeClass(ctx.data, tx, accountId, player, body, ctx.now()),
        );
        await idem?.storeInTx(tx, 200, r);
        return r;
      });
      warmLoadout(ctx, accountId);
      return res;
    },
  });
}
