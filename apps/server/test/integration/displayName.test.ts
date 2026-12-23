// GDD 15.1 display names (PATCH /v1/me/name): validation, chat + IP blocklists, unique by
// folded key, 30-day cooldown after the first (free) rename, and the current name shown on
// leaderboards, chat history and the guild-free /me. GDD 15.5: +10 refine success is
// announced on the system channel.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadIpBlocklist } from '../../src/services/displayName.js';
import { boostParty, grant } from './fixtures.js';
import { call, createTestApp, errorCode, guest, type Session, type TestApp } from './helpers.js';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

/** A fresh name (names are unique across the shared test database). */
function fresh(prefix = '旅團'): string {
  return `${prefix}${randomUUID().slice(0, 8)}`;
}

function rename(s: Session, displayName: string, key?: string) {
  return call(t, s, 'PATCH', '/v1/me/name', { displayName }, key ?? randomUUID());
}

interface MeAccount {
  displayName: string;
  nameChangedAt: number | null;
  nextNameChangeAt: number;
}

async function meAccount(s: Session): Promise<MeAccount> {
  const res = await call(t, s, 'GET', '/v1/me');
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{ account: MeAccount }>().account;
}

describe('PATCH /v1/me/name', () => {
  it('first rename is free; the next waits 30 days (NAME_COOLDOWN with the time)', async () => {
    const s = await guest(t);
    const before = await meAccount(s);
    expect(before.displayName).toMatch(/^旅人/);
    expect(before).toMatchObject({ nameChangedAt: null, nextNameChangeAt: 0 });

    const name = fresh();
    const res = await rename(s, `  ${name} `);
    expect(res.statusCode, res.body).toBe(200);
    const day = 86_400_000;
    expect(res.json()).toEqual({
      displayName: name,
      nameChangedAt: t.clock.t,
      nextChangeAt: t.clock.t + 30 * day,
    });
    expect(await meAccount(s)).toMatchObject({
      displayName: name,
      nameChangedAt: t.clock.t,
      nextNameChangeAt: t.clock.t + 30 * day,
    });

    t.clock.advance(29 * 86400);
    const early = await rename(s, fresh());
    expect(early.statusCode).toBe(409);
    expect(early.json()).toMatchObject({
      error: { code: 'NAME_COOLDOWN', details: { nextChangeAt: t.clock.t + day } },
    });

    t.clock.advance(86400);
    const later = fresh();
    const ok = await rename(s, later);
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await meAccount(s)).displayName).toBe(later);
  });

  it('replays the same Idempotency-Key without spending the cooldown twice', async () => {
    const s = await guest(t);
    const key = randomUUID();
    const name = fresh();
    const a = await rename(s, name, key);
    const b = await rename(s, name, key);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.json()).toEqual(a.json());
    const missing = await call(t, s, 'PATCH', '/v1/me/name', { displayName: fresh() }, null);
    expect(missing.statusCode).toBe(400);
  });

  it('rejects bad names with NAME_INVALID and the reason', async () => {
    const s = await guest(t);
    // an IP term that fits in a name (spaces removed)
    const ip = loadIpBlocklist().find((w) => w.replace(/\s+/g, '').length <= 12) ?? '';
    expect(ip.length).toBeGreaterThan(0);
    const chatWord = t.game.data.online.chat.blocklist[0] ?? '';
    const cases: [string, string][] = [
      ['a', 'length'],
      ['一二三四五六七八九十壹貳參', 'length'],
      ['ab*cd', 'chars'],
      [`x${chatWord.toUpperCase()}`.slice(0, 12), 'blocked'],
      [ip.replace(/\s+/g, ''), 'blocked'],
      ['旅人ab12', 'reserved'],
    ];
    for (const [name, reason] of cases) {
      const res = await rename(s, name);
      expect(res.statusCode, name).toBe(400);
      expect(res.json(), name).toMatchObject({
        error: { code: 'NAME_INVALID', details: { reason } },
      });
    }
    // nothing was spent: the first valid rename is still free
    expect(await meAccount(s)).toMatchObject({ nameChangedAt: null });
  });

  it('is unique case / width insensitively; concurrent claims: exactly one wins', async () => {
    const [a, b, c] = await Promise.all([guest(t), guest(t), guest(t)]);
    const base = `n${randomUUID().slice(0, 8)}`;
    const wide = base.replace(/[a-z0-9]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xfee0));
    const results = await Promise.all([rename(a, base), rename(b, wide.toUpperCase())]);
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409]);
    const loser = results.find((r) => r.statusCode === 409);
    expect(loser === undefined ? '' : errorCode(loser)).toBe('NAME_TAKEN');
    // later attempts by a third account are refused too, with spaces added
    const late = await rename(c, `${base.slice(0, 4)} ${base.slice(4)}`);
    expect(late.statusCode).toBe(409);
    expect(errorCode(late)).toBe('NAME_TAKEN');
    // a different case of one's own name is fine (same key, same account)
    const winner = results[0]?.statusCode === 200 ? a : b;
    t.clock.advance(31 * 86400);
    const own = await rename(winner, base.toUpperCase());
    expect(own.statusCode, own.body).toBe(200);
  });

  it('leaderboards and chat history show the current name', async () => {
    const s = await guest(t);
    await boostParty(t, s.accountId, 12);
    await t.app.rune.leaderboards.recordLevel(s.accountId, 12, t.clock.t);
    t.clock.advance(5);
    await t.app.rune.chat.send(s.accountId, 'world', 'hello caravan');
    const name = fresh('改名');
    expect((await rename(s, name)).statusCode).toBe(200);

    const board = await call(t, s, 'GET', '/v1/leaderboards/level');
    const entry = board
      .json<{ entries: { accountId: string; displayName: string }[] }>()
      .entries.find((e) => e.accountId === s.accountId);
    expect(entry?.displayName).toBe(name);

    const hist = await call(t, s, 'GET', '/v1/chat/history?channel=world');
    const mine = hist
      .json<{ messages: { senderId: string | null; senderName: string | null }[] }>()
      .messages.filter((m) => m.senderId === s.accountId);
    expect(mine.length).toBeGreaterThan(0);
    for (const m of mine) expect(m.senderName).toBe(name);
  });
});

describe('+10 refine announcement (GDD 15.5)', () => {
  it('posts a system message with the player name and item name once +10 succeeds', async () => {
    const s = await guest(t);
    const name = fresh('鍛冶');
    expect((await rename(s, name)).statusCode).toBe(200);
    const [w] = await grant(t, s.accountId, {
      items: [{ baseId: 'sword_1', rarity: 'common', ilvl: 1 }],
      gold: 50_000_000,
      materials: { refine_ore: 2000, guardStone: 100 },
    });
    // start at +9 (fixture shortcut)
    const row = await t.db.item.findUniqueOrThrow({ where: { id: w ?? '' } });
    await t.db.item.update({
      where: { id: row.id },
      data: { refine: 9, data: { ...(row.data as object), refine: 9 } },
    });
    let to = 9;
    for (let i = 0; i < 200 && to < 10; i++) {
      t.clock.advance(1.1);
      const res = await call(t, s, 'POST', '/v1/items/refine', { itemId: w, guard: true });
      expect(res.statusCode, res.body).toBe(200);
      to = res.json<{ to: number }>().to;
    }
    expect(to).toBe(10);
    const hist = await call(t, s, 'GET', '/v1/chat/history?channel=system');
    const msgs = hist
      .json<{ messages: { text: string; kind?: string }[] }>()
      .messages.filter((m) => m.kind === 'refine.success' && m.text.includes(name));
    const swordName = t.game.data.items.get('sword_1')?.name ?? '';
    expect(msgs.map((m) => m.text)).toEqual([`${name} 將「${swordName}」精煉到 +10！`]);
  });
});
