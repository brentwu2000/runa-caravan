// ROADMAP M6 acceptance: tampered requests (unknown itemId, another account's itemId,
// negative numbers, client-sent time) are rejected.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createTestApp, errorCode, guest, type Session, type TestApp } from './helpers.js';

let t: TestApp;
let a: Session;
let b: Session;
let aBag: string[];
let bBag: string[];

async function bagOf(s: Session): Promise<string[]> {
  const res = await call(t, s, 'GET', '/v1/me');
  return res.json<{ bag: { id: string }[] }>().bag.map((i) => i.id);
}

beforeAll(async () => {
  t = await createTestApp();
  a = await guest(t);
  b = await guest(t);
  for (const s of [a, b]) {
    await t.db.player.update({ where: { accountId: s.accountId }, data: { filterRules: [] } });
  }
  t.clock.advance(3600);
  for (const s of [a, b])
    expect((await call(t, s, 'POST', '/v1/idle/settle')).statusCode).toBe(200);
  aBag = await bagOf(a);
  bBag = await bagOf(b);
  expect(aBag.length).toBeGreaterThan(0);
  expect(bBag.length).toBeGreaterThan(0);
});
afterAll(async () => {
  await t.close();
});

describe('tampering', () => {
  it('rejects a nonexistent itemId', async () => {
    const res = await call(t, a, 'POST', '/v1/items/salvage', {
      itemIds: ['00000000-0000-4000-8000-000000000000'],
    });
    expect(res.statusCode).toBe(404);
    expect(errorCode(res)).toBe('ITEM_NOT_FOUND');
  });

  it("rejects another account's itemId and leaves the item alone", async () => {
    const target = bBag[0] ?? '';
    const res = await call(t, a, 'POST', '/v1/items/salvage', { itemIds: [aBag[0], target] });
    expect(res.statusCode).toBe(404);
    expect(errorCode(res)).toBe('ITEM_NOT_FOUND');
    expect(await t.db.item.findUnique({ where: { id: target } })).not.toBeNull();
    // the whole batch rolled back: a's own item is still there too
    expect(await t.db.item.findUnique({ where: { id: aBag[0] ?? '' } })).not.toBeNull();
    const bMe = await call(t, b, 'GET', '/v1/me');
    expect(bMe.json<{ bag: unknown[] }>().bag).toHaveLength(bBag.length);
  });

  it('rejects equipped items for salvage', async () => {
    const me = await call(t, a, 'GET', '/v1/me');
    const sword = me.json<{ party: { equipment: { id: string }[] }[] }>().party[0]?.equipment[0]
      ?.id;
    const res = await call(t, a, 'POST', '/v1/items/salvage', { itemIds: [sword] });
    expect(res.statusCode).toBe(409);
    expect(errorCode(res)).toBe('ITEM_NOT_IN_INVENTORY');
  });

  it('rejects negative numbers, wrong types and client-sent time', async () => {
    const cases: [string, unknown][] = [
      ['/v1/items/salvage', { itemIds: [-1] }],
      ['/v1/items/salvage', { itemIds: [] }],
      ['/v1/items/salvage', { itemIds: 'abc' }],
      ['/v1/items/salvage', { itemIds: [aBag[0], aBag[0]] }],
      ['/v1/items/salvage', { itemIds: [aBag[0]], ore: -100 }],
      ['/v1/idle/settle', { dtSec: -3600 }],
      ['/v1/idle/settle', { now: 9_999_999_999_999 }],
      ['/v1/idle/settle', { gold: -5 }],
      ['/v1/idle/map', { mapId: -1 }],
      ['/v1/idle/map', {}],
    ];
    for (const [url, payload] of cases) {
      const res = await call(t, a, 'POST', url, payload);
      expect(res.statusCode, `${url} ${JSON.stringify(payload)}`).toBe(400);
      expect(errorCode(res)).toBe('VALIDATION_ERROR');
    }
    // nothing changed
    expect(await bagOf(a)).toEqual(aBag);
  });

  it('rejects unknown and locked maps', async () => {
    const unknown = await call(t, a, 'POST', '/v1/idle/map', { mapId: 'nowhere' });
    expect(errorCode(unknown)).toBe('UNKNOWN_MAP');
    const locked = await call(t, a, 'POST', '/v1/idle/map', { mapId: 'mossgrove_hollow' });
    expect(locked.statusCode).toBe(403);
    expect(errorCode(locked)).toBe('MAP_LOCKED');
  });

  it('rejects missing, forged and expired access tokens', async () => {
    const none = await t.app.inject({ method: 'GET', url: '/v1/me' });
    expect(none.statusCode).toBe(401);
    expect(errorCode(none)).toBe('UNAUTHORIZED');
    const forged = await call(
      t,
      { ...a, pin: true, accessToken: `${a.accessToken.slice(0, -4)}AAAA` },
      'GET',
      '/v1/me',
    );
    expect(errorCode(forged)).toBe('UNAUTHORIZED');
    const c = await guest(t);
    t.clock.advance(16 * 60);
    const expired = await call(t, { ...c, pin: true }, 'GET', '/v1/me');
    expect(expired.statusCode).toBe(401);
    expect(errorCode(expired)).toBe('TOKEN_EXPIRED');
  });

  it('rejects validly signed tokens for a non-uuid or unknown account with 401', async () => {
    for (const sub of ['not-a-uuid', '00000000-0000-4000-8000-000000000000']) {
      const token = await t.app.rune.signer.signAccess(sub);
      for (const [method, url] of [
        ['GET', '/v1/me'],
        ['POST', '/v1/idle/settle'],
      ] as const) {
        const res = await t.app.inject({
          method,
          url,
          headers: { authorization: `Bearer ${token}`, 'idempotency-key': `k-${sub}-${url}` },
          ...(method === 'POST' ? { payload: {} } : {}),
        });
        expect(res.statusCode).toBe(401);
        expect(errorCode(res)).toBe('UNAUTHORIZED');
      }
    }
  });

  it('salvages own bag items: ore credited, items gone, version bumped', async () => {
    const before = await call(t, b, 'GET', '/v1/me');
    const v = before.json<{ player: { stateVersion: number } }>().player.stateVersion;
    const target = bBag[0] ?? '';
    const res = await call(t, b, 'POST', '/v1/items/salvage', { itemIds: [target] });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      ore: number;
      stateVersion: number;
      materials: Record<string, number>;
    }>();
    expect(body.ore).toBeGreaterThan(0);
    expect(body.stateVersion).toBe(v + 1);
    expect(await t.db.item.findUnique({ where: { id: target } })).toBeNull();
  });

  it('keys are per account: the same key on two accounts is two requests', async () => {
    const key = 'shared-key-12345';
    const ra = await call(
      t,
      a,
      'POST',
      '/v1/items/salvage',
      { itemIds: [aBag[1] ?? aBag[0]] },
      key,
    );
    expect(ra.statusCode).toBe(200);
    const rb = await call(
      t,
      b,
      'POST',
      '/v1/items/salvage',
      { itemIds: [aBag[1] ?? aBag[0]] },
      key,
    );
    expect(rb.statusCode).toBe(404);
  });
});
