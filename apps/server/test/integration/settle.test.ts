// ROADMAP M6 acceptance: settle grows level and bag; Idempotency-Key replays; 20 concurrent
// settles take effect once; every item create / destroy is in item_audit.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createTestApp, errorCode, guest, type Session, type TestApp } from './helpers.js';

interface MeBody {
  player: {
    level: number;
    gold: number;
    stateVersion: number;
    mapId: string;
    lastSettledAt: number;
  };
  party: {
    level: number;
    derived: Record<string, number>;
    equipment: { id: string; stats: Record<string, number> }[];
  }[];
  bag: { id: string }[];
}

interface SettleBody {
  summary: {
    kills: number;
    levelUps: number;
    levelsGained: number[];
    memberLevels: { from: number; to: number }[];
    dtSec: number;
    drops: { id: string }[];
    fallback: boolean;
    retreat?: { fromMapId: string; toMapId: string; reason?: string };
    bagFullSalvaged: number;
  };
  state: {
    stateVersion: number;
    newItems: { id: string }[];
    level: number;
    gold: number;
    mapId: string;
    party: { level: number }[];
  };
  script: unknown[];
}

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

async function me(s: Session): Promise<MeBody> {
  const res = await call(t, s, 'GET', '/v1/me');
  expect(res.statusCode).toBe(200);
  return res.json<MeBody>();
}

/** Keep every drop (empty filter) so the bag visibly grows. */
async function keepAll(s: Session): Promise<void> {
  await t.db.player.update({ where: { accountId: s.accountId }, data: { filterRules: [] } });
}

async function itemCount(s: Session): Promise<number> {
  return t.db.item.count({ where: { ownerPlayerId: s.accountId } });
}

describe('POST /v1/idle/settle', () => {
  it('new account -> settle -> level and bag increase', async () => {
    const s = await guest(t);
    const before = await me(s);
    expect(before.party).toHaveLength(3);
    expect(before.party.every((c) => c.level === 1 && c.equipment.length === 1)).toBe(true);
    expect(before.bag).toHaveLength(0);
    // display values from core: starter sword_1 atk 11; per-member derived stats
    expect(before.party.every((c) => c.equipment[0]?.stats['atk'] === 11)).toBe(true);
    for (const c of before.party) {
      expect(c.derived['maxHp']).toBeGreaterThan(0);
      expect(c.derived['atk']).toBeGreaterThanOrEqual(11);
      expect(Object.keys(c.derived)).toContain('critChance');
    }
    expect(before.player.stateVersion).toBe(0);

    const tooSoon = await call(t, s, 'POST', '/v1/idle/settle');
    expect(tooSoon.statusCode).toBe(429);
    expect(errorCode(tooSoon)).toBe('SETTLE_TOO_SOON');
    expect(tooSoon.headers['retry-after']).toBeDefined();

    await keepAll(s);
    t.clock.advance(2 * 3600);
    const res = await call(t, s, 'POST', '/v1/idle/settle');
    expect(res.statusCode).toBe(200);
    const body = res.json<SettleBody>();
    expect(body.summary.kills).toBeGreaterThan(0);
    expect(body.summary.levelUps).toBeGreaterThan(0);
    expect(body.summary.dtSec).toBe(7200);
    expect(body.state.newItems.length).toBeGreaterThan(0);
    expect(body.state.stateVersion).toBe(1);
    // per-member level range; levelUps stays the party total (playtest #11)
    expect(body.summary.memberLevels).toEqual(
      body.state.party.map((c) => ({ from: 1, to: c.level })),
    );
    expect(body.summary.levelUps).toBe(
      body.summary.memberLevels.reduce((n, m) => n + m.to - m.from, 0),
    );
    expect(body.summary.retreat).toBeUndefined();

    const after = await me(s);
    expect(after.player.level).toBeGreaterThan(1);
    expect(after.party.every((c) => c.level > 1)).toBe(true);
    expect(after.bag.length).toBe(body.state.newItems.length);
    expect(after.player.gold).toBe(body.state.gold);
    expect(after.player.gold).toBeGreaterThan(0);
    expect(after.player.stateVersion).toBe(1);
    expect(after.player.lastSettledAt).toBe(t.clock.t);
  });

  it('a map the party cannot clear retreats along unlockAfter and reports it', async () => {
    const s = await guest(t);
    await t.db.player.update({
      where: { accountId: s.accountId },
      data: { mapId: 'mossgrove_1' },
    });
    t.clock.advance(600);
    const res = await call(t, s, 'POST', '/v1/idle/settle');
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json<SettleBody>();
    expect(body.summary.fallback).toBe(true);
    expect(body.summary.retreat?.fromMapId).toBe('mossgrove_1');
    expect(body.summary.retreat?.toMapId).toBe(body.state.mapId);
    expect(body.state.mapId).not.toBe('mossgrove_1');
    expect(body.summary.retreat?.reason).toMatch(/^(low_damage|burst_death|resist_gap)$/);
  });

  it('counts drops salvaged because the bag was full (bagFullSalvaged)', async () => {
    const s = await guest(t);
    await t.db.player.update({
      where: { accountId: s.accountId },
      data: { filterRules: [], bagCapacity: 1 },
    });
    t.clock.advance(2 * 3600);
    const res = await call(t, s, 'POST', '/v1/idle/settle');
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json<SettleBody>();
    expect(body.state.newItems.length).toBeLessThanOrEqual(1);
    expect(body.summary.bagFullSalvaged).toBeGreaterThan(0);
  });

  it('dt is capped at 12 hours (server clock)', async () => {
    const s = await guest(t);
    t.clock.advance(30 * 3600);
    const res = await call(t, s, 'POST', '/v1/idle/settle');
    expect(res.statusCode).toBe(200);
    expect(res.json<SettleBody>().summary.dtSec).toBe(12 * 3600);
  });

  it('the same Idempotency-Key replays the same result without new items', async () => {
    const s = await guest(t);
    await keepAll(s);
    t.clock.advance(3600);
    const key = randomUUID();
    const first = await call(t, s, 'POST', '/v1/idle/settle', undefined, key);
    expect(first.statusCode).toBe(200);
    const items = await itemCount(s);

    t.clock.advance(3600); // a real second settle would now succeed
    const again = await call(t, s, 'POST', '/v1/idle/settle', undefined, key);
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json()).toEqual(first.json());
    expect(await itemCount(s)).toBe(items);
    expect((await me(s)).player.stateVersion).toBe(1);

    // concurrent requests sharing one fresh key: one settle, everyone gets its result
    const key2 = randomUUID();
    const many = await Promise.all(
      Array.from({ length: 5 }, () => call(t, s, 'POST', '/v1/idle/settle', undefined, key2)),
    );
    expect(many.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
    // replays come from jsonb (key order may differ): compare structurally
    for (const r of many) expect(r.json()).toEqual(many[0]?.json());
    expect(many.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(4);
    expect((await me(s)).player.stateVersion).toBe(2);
  });

  it('rejects a reused key with a different request, and a missing key', async () => {
    const s = await guest(t);
    const key = randomUUID();
    t.clock.advance(60);
    expect((await call(t, s, 'POST', '/v1/idle/settle', {}, key)).statusCode).toBe(200);
    const other = await call(t, s, 'POST', '/v1/idle/map', { mapId: 'wheatfield_1' }, key);
    expect(other.statusCode).toBe(422);
    expect(errorCode(other)).toBe('IDEMPOTENCY_KEY_MISMATCH');
    const none = await call(t, s, 'POST', '/v1/idle/settle', undefined, null);
    expect(none.statusCode).toBe(400);
    expect(errorCode(none)).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const bad = await call(t, s, 'POST', '/v1/idle/settle', undefined, 'bad key!');
    expect(errorCode(bad)).toBe('IDEMPOTENCY_KEY_INVALID');
  });

  it('a 429 result is not stored: the same key works once the interval has passed', async () => {
    const s = await guest(t);
    const key = randomUUID();
    const early = await call(t, s, 'POST', '/v1/idle/settle', undefined, key);
    expect(errorCode(early)).toBe('SETTLE_TOO_SOON');
    t.clock.advance(15);
    const later = await call(t, s, 'POST', '/v1/idle/settle', undefined, key);
    expect(later.statusCode).toBe(200);
  });

  it('20 concurrent settles for one account take effect once', async () => {
    const s = await guest(t);
    await keepAll(s);
    t.clock.advance(4 * 3600);
    const res = await Promise.all(
      Array.from({ length: 20 }, () => call(t, s, 'POST', '/v1/idle/settle')),
    );
    const ok = res.filter((r) => r.statusCode === 200);
    expect(ok).toHaveLength(1);
    for (const r of res.filter((x) => x.statusCode !== 200)) {
      expect(r.statusCode).toBe(429);
      expect(['SETTLE_TOO_SOON', 'RATE_LIMITED']).toContain(errorCode(r));
    }
    const won = ok[0]?.json<SettleBody>();
    const after = await me(s);
    expect(after.player.stateVersion).toBe(1);
    expect(after.bag.length).toBe(won?.state.newItems.length);
    const audits = await t.db.itemAudit.count({
      where: { toPlayer: s.accountId, action: 'create', reason: 'settle_drop' },
    });
    expect(audits).toBe(won?.state.newItems.length);
  });

  it('every item create and destroy is in item_audit', async () => {
    const s = await guest(t);
    await keepAll(s);
    t.clock.advance(3600);
    expect((await call(t, s, 'POST', '/v1/idle/settle')).statusCode).toBe(200);
    const bag = (await me(s)).bag;
    expect(bag.length).toBeGreaterThan(1);
    const salvaged = bag.slice(0, 2).map((i) => i.id);
    const sv = await call(t, s, 'POST', '/v1/items/salvage', { itemIds: salvaged });
    expect(sv.statusCode).toBe(200);
    // a small bag forces the full-bag rule to destroy stored items during settlement
    await t.db.player.update({ where: { accountId: s.accountId }, data: { bagCapacity: 3 } });
    t.clock.advance(3600);
    const st = await call(t, s, 'POST', '/v1/idle/settle');
    expect(st.statusCode).toBe(200);
    const destroyedBySettle = st.json<{ state: { destroyedItemIds: string[] } }>().state
      .destroyedItemIds;
    expect(destroyedBySettle.length).toBeGreaterThan(0);

    const live = await t.db.item.findMany({ where: { ownerPlayerId: s.accountId } });
    const creates = await t.db.itemAudit.findMany({
      where: { toPlayer: s.accountId, action: 'create' },
    });
    const destroys = await t.db.itemAudit.findMany({
      where: { fromPlayer: s.accountId, action: 'destroy' },
    });
    const created = new Set(creates.map((a) => a.itemId));
    const destroyed = new Set(destroys.map((a) => a.itemId));
    expect(created.size).toBe(creates.length);
    for (const it of live) expect(created.has(it.id)).toBe(true);
    for (const id of [...salvaged, ...destroyedBySettle]) {
      expect(destroyed.has(id)).toBe(true);
      expect(created.has(id)).toBe(true);
    }
    // created = still alive + destroyed, nothing appears or vanishes outside the audit
    expect(created.size).toBe(live.length + destroyed.size);
    expect(destroys.find((d) => d.itemId === salvaged[0])?.reason).toBe('salvage');
  });
});
