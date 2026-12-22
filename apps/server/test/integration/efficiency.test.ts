// Efficiency cache in Redis (key carries the data version, 24 h TTL), merged recomputes,
// and map changes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadoutHash } from '@rune/core';
import { loadIdleState } from '../../src/services/player.js';
import { call, createTestApp, errorCode, guest, type TestApp } from './helpers.js';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp({ mergeMs: 150 });
});
afterAll(async () => {
  await t.close();
});

async function clearEff(): Promise<void> {
  const keys = await t.redis.keys('eff:*');
  if (keys.length > 0) await t.redis.del(...keys);
}

describe('efficiency cache', () => {
  it('stores eff:<loadoutHash>:<mapId>:<dataVersion> for 24 h and reuses it', async () => {
    await clearEff();
    const s = await guest(t);
    const st = await loadIdleState(t.db, t.game.data, s.accountId);
    const key = `eff:${loadoutHash(st.party)}:wheatfield_1:${t.game.version}`;
    const eff = t.app.rune.efficiency;
    const n0 = eff.computeCount;
    t.clock.advance(60);
    expect((await call(t, s, 'POST', '/v1/idle/settle')).statusCode).toBe(200);
    expect(eff.computeCount).toBe(n0 + 1);
    const ttl = await t.redis.ttl(key);
    expect(ttl).toBeGreaterThan(86_000);
    expect(ttl).toBeLessThanOrEqual(86_400);
    // a second new account has the same starter loadout: cache hit
    const s2 = await guest(t);
    t.clock.advance(15);
    expect((await call(t, s2, 'POST', '/v1/idle/settle')).statusCode).toBe(200);
    expect(eff.computeCount).toBe(n0 + 1);
  });

  it('merges loadout changes within the window into one recompute', async () => {
    const eff = t.app.rune.efficiency;
    // let warm-ups scheduled by earlier settlements finish first
    await new Promise((r) => setTimeout(r, 400));
    await eff.idle();
    expect(eff.pendingCount()).toBe(0);
    await clearEff();
    const s = await guest(t);
    const n0 = eff.computeCount;
    let loads = 0;
    const load = async (): Promise<{ party: never[]; mapId: string } | null> => {
      loads += 1;
      const st = await loadIdleState(t.db, t.game.data, s.accountId);
      return { party: st.party as never[], mapId: 'wheatfield_1' };
    };
    for (let i = 0; i < 5; i++) eff.schedule(s.accountId, load);
    expect(eff.pendingCount()).toBe(1);
    await new Promise((r) => setTimeout(r, 400));
    await eff.idle();
    expect(loads).toBe(1);
    expect(eff.computeCount).toBe(n0 + 1);
  });

  it('changes map only to unlocked maps and right after a settlement', async () => {
    const s = await guest(t);
    await t.db.player.update({
      where: { accountId: s.accountId },
      data: { unlockedMaps: ['wheatfield_1', 'wheatfield_2'] },
    });
    t.clock.advance(120);
    const stale = await call(t, s, 'POST', '/v1/idle/map', { mapId: 'wheatfield_2' });
    expect(stale.statusCode).toBe(409);
    expect(errorCode(stale)).toBe('SETTLE_REQUIRED');
    expect((await call(t, s, 'POST', '/v1/idle/settle')).statusCode).toBe(200);
    const ok = await call(t, s, 'POST', '/v1/idle/map', { mapId: 'wheatfield_2' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ mapId: 'wheatfield_2', stateVersion: 2 });
    t.clock.advance(60);
    const st = await call(t, s, 'POST', '/v1/idle/settle');
    expect(st.json<{ summary: { requestedMapId: string } }>().summary.requestedMapId).toBe(
      'wheatfield_2',
    );
  });
});
