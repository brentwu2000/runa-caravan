// Re-warms the efficiency cache after a loadout change (map, party, equipped items): the
// changes within the merge window (3 s) collapse into one background recompute. Settlement
// always reads the loadout from the database, so it uses the new efficiency either way.
import type { AppContext } from '../context.js';
import { loadIdleState } from '../services/player.js';

export function warmLoadout(ctx: AppContext, accountId: string): void {
  ctx.efficiency.schedule(accountId, async () => {
    const p = await ctx.db.player.findUnique({ where: { accountId } });
    if (p === null) return null;
    const st = await loadIdleState(ctx.db, ctx.data, accountId);
    return { party: st.party, mapId: p.mapId };
  });
}
