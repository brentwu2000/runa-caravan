// ROADMAP M11 (server half): guild lifecycle with permission failures, donation / level-up
// / techs, guild chat (members only), guild boss (10 accounts attack concurrently: the pool
// damage equals the sum of the attempt records exactly; daily limit and reset; enhanced
// stage), weekly settlement (reward ratios; a rerun pays nothing more).
import { randomUUID } from 'node:crypto';
import { guildBossHp, guildBossRewardPool, loadoutHash, splitByContribution } from '@rune/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadIdleState, jsonCounts } from '../../src/services/player.js';
import { boostParty, grant } from './fixtures.js';
import {
  call,
  createTestApp,
  errorCode,
  guest,
  settleBus,
  WsClient,
  type Session,
  type TestApp,
  type WsMessage,
} from './helpers.js';

interface Detail {
  id: string;
  name: string;
  level: number;
  funds: number;
  memberCount: number;
  memberCap: number;
  techs: Record<string, number>;
  myRole: string | null;
  members: { accountId: string; role: string; contribution: number }[];
  applications: { accountId: string }[];
}
interface Action {
  guild: Detail | null;
  state: { stateVersion: number; gold: number; materials: Record<string, number> } | null;
}
interface Pool {
  week: string;
  stage: number;
  enhanced: boolean;
  poolMax: number;
  poolRemaining: number;
  totalDamage: number;
}
interface Attack {
  attemptId: string;
  damage: number;
  defeated: boolean;
  stage: number;
  enhanced: boolean;
  attemptsLeft: number;
  pool: Pool;
  script: unknown[];
  state: { stateVersion: number };
}

let t: TestApp;
const clients: WsClient[] = [];

const uniq = (): string => randomUUID().replaceAll('-', '').slice(0, 6);

async function founder(level = 40, gold = 50_000): Promise<Session> {
  const s = await guest(t);
  await boostParty(t, s.accountId, level);
  if (gold > 0) await grant(t, s.accountId, { gold });
  return s;
}

async function post(s: Session, url: string, payload: unknown = {}) {
  return call(t, s, 'POST', url, payload);
}

async function ok<T = Action>(s: Session, url: string, payload: unknown = {}): Promise<T> {
  const r = await post(s, url, payload);
  if (r.statusCode !== 200) throw new Error(`${url}: ${r.statusCode} ${r.body}`);
  return r.json<T>();
}

async function createGuild(leader: Session, name = `G${uniq()}`): Promise<Detail> {
  const r = await ok(leader, '/v1/guilds', { name });
  if (r.guild === null) throw new Error('no guild');
  return r.guild;
}

/** Applies and gets approved by `by`. */
async function join(s: Session, guildId: string, by: Session): Promise<void> {
  await ok(s, `/v1/guilds/${guildId}/apply`);
  await ok(by, `/v1/guilds/${guildId}/approve`, { accountId: s.accountId });
}

beforeAll(async () => {
  t = await createTestApp();
  await t.app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  for (const c of clients) await c.close();
  await t.db.mvpEvent.updateMany({
    where: { closedAt: null },
    data: { closedAt: new Date(t.clock.t) },
  });
  await t.close();
});

describe('guild lifecycle (GDD 15.3)', () => {
  it('create -> apply -> approve -> promote -> transfer -> kick -> leave, with permission failures', async () => {
    const low = await founder(10);
    const name = `Gx${uniq()}`;
    expect(errorCode(await post(low, '/v1/guilds', { name }))).toBe('GUILD_LEVEL_TOO_LOW');
    const poor = await founder(40, 0);
    expect(errorCode(await post(poor, '/v1/guilds', { name }))).toBe('NOT_ENOUGH_GOLD');

    const A = await founder();
    expect(errorCode(await post(A, '/v1/guilds', { name: 'x' }))).toBe('GUILD_NAME_INVALID');
    expect(errorCode(await post(A, '/v1/guilds', { name: 'badword1' }))).toBe('GUILD_NAME_INVALID');
    const before = await t.db.player.findUniqueOrThrow({ where: { accountId: A.accountId } });
    const created = await ok(A, '/v1/guilds', { name });
    const g = created.guild as Detail;
    expect(g).toMatchObject({ name, level: 1, memberCount: 1, memberCap: 28, myRole: 'leader' });
    expect(created.state?.gold).toBe(Number(before.gold) - 50_000);
    expect(created.state?.stateVersion).toBe(before.stateVersion + 1);
    expect(errorCode(await post(A, '/v1/guilds', { name: `Gy${uniq()}` }))).toBe(
      'GUILD_ALREADY_MEMBER',
    );
    const D = await founder();
    expect(errorCode(await post(D, '/v1/guilds', { name: name.toUpperCase() }))).toBe(
      'GUILD_NAME_TAKEN',
    );

    // search
    const list = await call(t, A, 'GET', `/v1/guilds?q=${encodeURIComponent(name.slice(1))}`);
    expect(list.json<{ guilds: { id: string }[] }>().guilds.map((x) => x.id)).toContain(g.id);

    const B = await founder(30, 0);
    const C = await founder(30, 0);
    const ws = await WsClient.connect(t, C);
    clients.push(ws);
    const url = (p: string): string => `/v1/guilds/${g.id}/${p}`;
    await ok(B, url('apply'));
    expect(errorCode(await post(B, url('apply')))).toBe('GUILD_APPLICATION_EXISTS');
    expect(errorCode(await post(C, url('approve'), { accountId: B.accountId }))).toBe(
      'GUILD_NOT_MEMBER',
    );
    // the leader sees the application; idempotent replay of the approval
    const seen = await call(t, A, 'GET', `/v1/guilds/${g.id}`);
    expect(seen.json<Detail>().applications.map((a) => a.accountId)).toEqual([B.accountId]);
    const key = randomUUID();
    const r1 = await call(t, A, 'POST', url('approve'), { accountId: B.accountId }, key);
    const r2 = await call(t, A, 'POST', url('approve'), { accountId: B.accountId }, key);
    expect(r1.statusCode).toBe(200);
    expect(r2.headers['idempotent-replayed']).toBe('true');
    expect(r2.json()).toEqual(r1.json());
    expect(r1.json<Action>().guild?.memberCount).toBe(2);

    await ok(C, url('apply'));
    expect(errorCode(await post(B, url('approve'), { accountId: C.accountId }))).toBe(
      'GUILD_PERMISSION_DENIED',
    );
    expect(errorCode(await post(B, url('promote'), { accountId: B.accountId }))).toBe(
      'GUILD_INVALID_TARGET',
    );
    await ok(A, url('promote'), { accountId: B.accountId });
    const joined = await ok(B, url('approve'), { accountId: C.accountId });
    expect(joined.guild?.members.find((m) => m.accountId === C.accountId)?.role).toBe('member');
    await ws.waitFor('guild.update', (d) => d['reason'] === 'joined');
    expect(errorCode(await post(B, url('kick'), { accountId: C.accountId }))).toBe(
      'GUILD_PERMISSION_DENIED',
    );
    expect(errorCode(await post(A, url('leave')))).toBe('GUILD_LEADER_MUST_TRANSFER');

    const tr = await ok(A, url('transfer'), { accountId: B.accountId });
    expect(tr.guild?.myRole).toBe('member');
    expect(tr.guild?.members.find((m) => m.accountId === B.accountId)?.role).toBe('leader');
    expect(errorCode(await post(A, url('kick'), { accountId: C.accountId }))).toBe(
      'GUILD_PERMISSION_DENIED',
    );
    const kicked = await ok(B, url('kick'), { accountId: C.accountId });
    expect(kicked.guild?.members.map((m) => m.accountId)).not.toContain(C.accountId);
    await ws.waitFor('guild.update', (d) => d['reason'] === 'kicked');
    const mine = await call(t, C, 'GET', '/v1/guilds/mine');
    expect(mine.json<{ guild: unknown }>().guild).toBeNull();
    // the kicked player learns it from /me (they may have been offline)
    const me = (await call(t, C, 'GET', '/v1/me')).json<{
      notices: { kind: string; data: Record<string, unknown> }[];
    }>();
    expect(me.notices.find((n) => n.kind === 'guild_kicked')?.data).toMatchObject({
      guildName: expect.any(String) as unknown,
    });
    expect(errorCode(await post(C, url('leave')))).toBe('GUILD_NOT_MEMBER');

    const left = await ok(A, url('leave'));
    expect(left.guild).toBeNull();
    // the last member leaving disbands the guild and frees its name
    await ok(B, url('leave'));
    expect((await call(t, B, 'GET', `/v1/guilds/${g.id}`)).statusCode).toBe(404);
    await createGuild(D, name);
  });

  it('rejects applications and caps officers', async () => {
    const L = await founder();
    const g = await createGuild(L);
    const url = (p: string): string => `/v1/guilds/${g.id}/${p}`;
    const ms = await Promise.all([1, 2, 3, 4].map(() => founder(20, 0)));
    for (const m of ms) await join(m, g.id, L);
    const X = await founder(20, 0);
    await ok(X, url('apply'));
    await ok(L, url('reject'), { accountId: X.accountId });
    expect(errorCode(await post(L, url('approve'), { accountId: X.accountId }))).toBe(
      'GUILD_APPLICATION_NOT_FOUND',
    );
    for (const m of ms.slice(0, 3)) await ok(L, url('promote'), { accountId: m.accountId });
    expect(errorCode(await post(L, url('promote'), { accountId: ms[3]?.accountId }))).toBe(
      'GUILD_OFFICERS_FULL',
    );
    const dem = await ok(L, url('demote'), { accountId: ms[0]?.accountId });
    expect(dem.guild?.members.filter((m) => m.role === 'officer')).toHaveLength(2);
  });
});

describe('donation, level-up and techs', () => {
  it('donations fund level-ups and techs; tech effects reach the party loadout', async () => {
    const L = await founder();
    const M = await founder(20, 0);
    const g = await createGuild(L);
    await join(M, g.id, L);
    const url = (p: string): string => `/v1/guilds/${g.id}/${p}`;

    expect(errorCode(await post(M, url('donate'), { currency: 'gold', amount: 150 }))).toBe(
      'DONATION_AMOUNT_INVALID',
    );
    expect(errorCode(await post(M, url('donate'), { currency: 'guildCoin', amount: 10 }))).toBe(
      'NOT_ENOUGH_MATERIALS',
    );
    await grant(t, M.accountId, { gold: 5000, materials: { guildCoin: 20_000 } });
    const d1 = await ok(M, url('donate'), { currency: 'gold', amount: 5000 });
    expect(d1.guild?.funds).toBe(50);
    expect(d1.state?.gold).toBe(0);
    const d2 = await ok(M, url('donate'), { currency: 'guildCoin', amount: 2950 });
    expect(d2.guild?.funds).toBe(3000);
    expect(d2.state?.materials['guildCoin']).toBe(20_000 - 2950);
    expect(d2.guild?.members.find((m) => m.accountId === M.accountId)?.contribution).toBe(3000);

    expect(errorCode(await post(M, url('level-up')))).toBe('GUILD_PERMISSION_DENIED');
    const up = await ok(L, url('level-up'));
    expect(up.guild).toMatchObject({ level: 2, funds: 0, memberCap: 29 });
    expect(errorCode(await post(L, url('level-up')))).toBe('GUILD_NOT_ENOUGH_FUNDS');

    expect(errorCode(await post(L, url('tech'), { techId: 'sturdy_wagons' }))).toBe(
      'GUILD_TECH_LOCKED',
    );
    expect(errorCode(await post(L, url('tech'), { techId: 'nope' }))).toBe('GUILD_TECH_UNKNOWN');
    expect(errorCode(await post(L, url('tech'), { techId: 'caravan_lore' }))).toBe(
      'GUILD_NOT_ENOUGH_FUNDS',
    );
    await ok(M, url('donate'), { currency: 'guildCoin', amount: 17_050 });

    const data = t.game.data;
    const hashBefore = loadoutHash((await loadIdleState(t.db, data, M.accountId)).party);
    for (let i = 0; i < 3; i++) await ok(L, url('tech'), { techId: 'caravan_lore' });
    const tech = await ok(L, url('tech'), { techId: 'coin_sense' });
    expect(tech.guild?.techs).toEqual({ caravan_lore: 3, coin_sense: 1 });
    expect(tech.guild?.funds).toBe(17_050 - 1000 - 2500 - 5000 - 2000);
    expect(errorCode(await post(L, url('tech'), { techId: 'caravan_lore' }))).toBe(
      'GUILD_TECH_MAX_LEVEL',
    );
    const st = await loadIdleState(t.db, data, M.accountId);
    expect(st.guildEffects).toEqual([
      { kind: 'economy', stat: 'xpGain', value: 0.06 },
      { kind: 'economy', stat: 'goldFind', value: 0.03 },
    ]);
    expect(st.party[0]?.bonusEffects).toEqual(expect.arrayContaining(st.guildEffects));
    expect(loadoutHash(st.party)).not.toBe(hashBefore);

    // leaving drops the bonus
    await ok(M, url('leave'));
    expect((await loadIdleState(t.db, data, M.accountId)).guildEffects).toEqual([]);
  });
});

describe('guild chat', () => {
  let seq = 0;
  async function say(ws: WsClient, text: string): Promise<WsMessage> {
    const clientId = `g${++seq}`;
    ws.send('chat.send', { channel: 'guild', text, clientId });
    const deadline = Date.now() + 5000;
    for (;;) {
      const m = ws.messages.find(
        (x) => (x.type === 'chat.ack' || x.type === 'error') && x.data['clientId'] === clientId,
      );
      if (m !== undefined) return m;
      if (Date.now() > deadline) throw new Error(`no reply to ${clientId}`);
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  it('is delivered to members only and has a per-guild history', async () => {
    const L = await founder();
    const M = await founder(5, 0);
    const O = await founder(40);
    const g = await createGuild(L);
    await join(M, g.id, L);
    await createGuild(O);
    const [wl, wm, wo] = await Promise.all([L, M, O].map((s) => WsClient.connect(t, s)));
    clients.push(wl as WsClient, wm as WsClient, wo as WsClient);
    const W = { l: wl as WsClient, m: wm as WsClient, o: wo as WsClient };

    // members below the world-channel level may talk in the guild channel
    expect((await say(W.m, 'hello guild')).type).toBe('chat.ack');
    const got = await W.l.waitFor('chat.message', (d) => d['text'] === 'hello guild');
    expect(got.data).toMatchObject({ channel: 'guild', senderId: M.accountId });
    expect((await say(W.o, 'other guild')).type).toBe('chat.ack');
    await settleBus();
    expect(W.o.all('chat.message').map((m) => m.data['text'])).not.toContain('hello guild');
    expect(W.l.all('chat.message').map((m) => m.data['text'])).not.toContain('other guild');

    const hist = async (s: Session) =>
      (await call(t, s, 'GET', '/v1/chat/history?channel=guild'))
        .json<{ messages: { text: string }[] }>()
        .messages.map((m) => m.text);
    expect(await hist(L)).toEqual(['hello guild']);
    expect(await hist(O)).toEqual(['other guild']);
    const row = await t.db.chatMessage.findFirst({ where: { text: 'hello guild' } });
    expect(row?.guildId).toBe(g.id);

    // after leaving: no sending, no history, no delivery
    await ok(M, `/v1/guilds/${g.id}/leave`);
    t.clock.advance(5);
    const refused = await say(W.m, 'still here?');
    expect(refused.type).toBe('error');
    expect(refused.data).toMatchObject({ code: 'GUILD_REQUIRED' });
    expect(await hist(M)).toEqual([]);
    t.clock.advance(5);
    expect((await say(W.l, 'bye')).type).toBe('chat.ack');
    await settleBus();
    expect(W.m.all('chat.message').map((m) => m.data['text'])).not.toContain('bye');
  });
});

describe('guild boss (GDD 15.3)', () => {
  let leader: Session;
  const members: Session[] = [];
  let guildId = '';
  let week = '';
  const attack = (s: Session) => post(s, `/v1/guilds/${guildId}/boss/attack`);

  beforeAll(async () => {
    leader = await founder();
    guildId = (await createGuild(leader)).id;
    members.push(leader);
    const rest = await Promise.all(Array.from({ length: 9 }, () => founder(40, 0)));
    for (const m of rest) {
      await join(m, guildId, leader);
      members.push(m);
    }
  });

  it('10 accounts attack concurrently: pool damage equals the sum of the attempt records', async () => {
    const ws = await WsClient.connect(t, members[3] as Session);
    clients.push(ws);
    const outsider = await founder(40, 0);
    expect(errorCode(await attack(outsider))).toBe('GUILD_NOT_MEMBER');

    const res = await Promise.all(members.map((m) => attack(m)));
    expect(res.map((r) => r.statusCode)).toEqual(members.map(() => 200));
    const bodies = res.map((r) => r.json<Attack>());
    week = bodies[0]?.pool.week ?? '';
    expect(bodies.every((b) => b.damage > 0 && b.script.length > 0)).toBe(true);
    expect(bodies.every((b) => b.attemptsLeft === 2 && !b.enhanced)).toBe(true);

    const w = await t.db.guildBossWeek.findUniqueOrThrow({
      where: { guildId_week: { guildId, week } },
    });
    const attempts = await t.db.guildBossAttempt.findMany({ where: { guildId, week } });
    const sum = attempts.reduce((s, a) => s + a.damage, 0);
    expect(attempts).toHaveLength(10);
    expect(Number(w.totalDamage)).toBe(sum);
    expect(sum).toBe(bodies.reduce((s, b) => s + b.damage, 0));
    expect(w.stage).toBe(0);
    // pool sized by members (10) × guild level 1
    expect(w.poolMax).toBe(guildBossHp(t.game.data, 1, members.length));
    expect(w.poolMax - w.poolRemaining).toBe(sum);
    // serialized on the week row: the pools seen after each attempt are all distinct
    const seen = bodies.map((b) => b.pool.poolRemaining).sort((a, b) => b - a);
    expect(new Set(seen).size).toBe(10);
    expect(seen[9]).toBe(w.poolRemaining);

    const msg = await ws.waitFor('guild.update', (d) => d['reason'] === 'boss');
    expect(msg.data).toMatchObject({ guildId });

    const status = await call(t, leader, 'GET', `/v1/guilds/${guildId}/boss`);
    const sb = status.json<{
      attemptsLeft: number;
      pool: Pool;
      ranking: { damage: number; attempts: number }[];
    }>();
    expect(sb.attemptsLeft).toBe(2);
    expect(sb.pool.totalDamage).toBe(sum);
    expect(sb.ranking.reduce((s, r) => s + r.damage, 0)).toBe(sum);
    expect(sb.ranking).toHaveLength(10);
  });

  it('allows 3 attempts per Asia/Taipei day and resets at midnight', async () => {
    const m = members[1] as Session;
    expect((await attack(m)).json<Attack>().attemptsLeft).toBe(1);
    expect((await attack(m)).json<Attack>().attemptsLeft).toBe(0);
    expect(errorCode(await attack(m))).toBe('GUILD_BOSS_NO_ATTEMPTS');
    const st = await call(t, m, 'GET', `/v1/guilds/${guildId}/boss`);
    const dayResetsAt = st.json<{ dayResetsAt: number; attemptsLeft: number }>().dayResetsAt;
    expect(st.json<{ attemptsLeft: number }>().attemptsLeft).toBe(0);
    // 2027-01-01 08:00 Taipei -> next Taipei midnight is 2027-01-01T16:00Z
    expect(dayResetsAt).toBe(Date.UTC(2027, 0, 1, 16));
    t.clock.t = dayResetsAt - 1000;
    expect(errorCode(await attack(m))).toBe('GUILD_BOSS_NO_ATTEMPTS');
    t.clock.t = dayResetsAt + 1000;
    const again = (await attack(m)).json<Attack>();
    expect(again.attemptsLeft).toBe(2);
    expect(again.pool.week).toBe(week);
  });

  it('a defeat moves to the enhanced boss (hp x2)', async () => {
    await t.db.guildBossWeek.update({
      where: { guildId_week: { guildId, week } },
      data: { poolRemaining: 1 },
    });
    const before = await t.db.guildBossWeek.findUniqueOrThrow({
      where: { guildId_week: { guildId, week } },
    });
    const kill = (await attack(members[2] as Session)).json<Attack>();
    expect(kill).toMatchObject({ damage: 1, defeated: true, stage: 0, enhanced: false });
    expect(kill.pool).toMatchObject({
      stage: 1,
      enhanced: true,
      poolMax: guildBossHp(t.game.data, 1, members.length, true),
      poolRemaining: guildBossHp(t.game.data, 1, members.length, true),
      totalDamage: Number(before.totalDamage) + 1,
    });
    const next = (await attack(members[2] as Session)).json<Attack>();
    expect(next).toMatchObject({ stage: 1, enhanced: true, defeated: false });
    expect(next.pool.poolRemaining).toBe(next.pool.poolMax - next.damage);
    const attempts = await t.db.guildBossAttempt.findMany({ where: { guildId, week } });
    expect(next.pool.totalDamage).toBe(attempts.reduce((s, a) => s + a.damage, 0));

    // a member joining mid-week grows the pool by one member's share (never shrinks)
    const late = await founder(40, 0);
    await join(late, guildId, leader);
    const grown = (await attack(late)).json<Attack>();
    const share =
      guildBossHp(t.game.data, 1, members.length + 1, true) -
      guildBossHp(t.game.data, 1, members.length, true);
    expect(grown.pool.poolMax).toBe(next.pool.poolMax + share);
    expect(grown.pool.poolRemaining).toBe(next.pool.poolRemaining + share - grown.damage);
    members.push(late);
  });

  it('weekly settlement pays the progress pool by damage share, once', async () => {
    const data = t.game.data;
    const attempts = await t.db.guildBossAttempt.groupBy({
      by: ['accountId'],
      where: { guildId, week },
      _sum: { damage: true },
    });
    const contributions = attempts.map((a) => ({ id: a.accountId, damage: a._sum.damage ?? 0 }));
    const total = contributions.reduce((s, c) => s + c.damage, 0);
    const before = new Map(
      (
        await t.db.player.findMany({
          where: { accountId: { in: members.map((m) => m.accountId) } },
        })
      ).map((p) => [p.accountId, p]),
    );

    // still this week: nothing is due
    expect((await t.app.rune.guildBossWeekly.tick()).settled).toEqual([]);
    const status = await call(t, leader, 'GET', `/v1/guilds/${guildId}/boss`);
    t.clock.t = status.json<{ weekResetsAt: number }>().weekResetsAt + 60_000;
    expect(t.clock.t).toBe(Date.UTC(2027, 0, 3, 16, 1));
    const run = await t.app.rune.guildBossWeekly.tick();
    const mine = run.settled.find((r) => r.guildId === guildId);
    expect(mine?.paid.slice().sort()).toEqual(contributions.map((c) => c.id).sort());

    const pool = guildBossRewardPool(data, 1);
    expect(pool.materials['guildCoin']).toBe(1200);
    const rewards = await t.db.guildBossReward.findMany({ where: { guildId, week } });
    expect(rewards).toHaveLength(members.length);
    const expected = splitByContribution(
      { ...pool.materials, '@runeBox': pool.runeBoxes },
      contributions,
    );
    const sums: Record<string, number> = {};
    let runeTotal = 0;
    for (const r of rewards) {
      const mats = jsonCounts(r.materials);
      const dmg = Number(r.damage);
      expect(r.defeats).toBe(1);
      for (const [k, amount] of Object.entries(pool.materials)) {
        const got = mats[k] ?? 0;
        sums[k] = (sums[k] ?? 0) + got;
        // ratio: within one unit of the exact damage share
        expect(Math.abs(got - (amount * dmg) / total)).toBeLessThan(1);
        expect(got).toBe(expected.get(r.accountId)?.[k] ?? 0);
      }
      const runes = r.runes as string[];
      runeTotal += runes.length;
      expect(runes.length).toBe(expected.get(r.accountId)?.['@runeBox'] ?? 0);
      // credited to the player exactly once
      const p = await t.db.player.findUniqueOrThrow({ where: { accountId: r.accountId } });
      const prev = before.get(r.accountId);
      expect(p.stateVersion).toBe((prev?.stateVersion ?? 0) + 1);
      const now = jsonCounts(p.materials);
      const was = jsonCounts(prev?.materials ?? {});
      for (const k of Object.keys(pool.materials)) {
        expect((now[k] ?? 0) - (was[k] ?? 0)).toBe(mats[k] ?? 0);
      }
      const rn = jsonCounts(p.runes);
      const rw = jsonCounts(prev?.runes ?? {});
      const gained = Object.keys(rn).reduce((s, k) => s + (rn[k] ?? 0) - (rw[k] ?? 0), 0);
      expect(gained).toBe(runes.length);
    }
    expect(sums).toEqual(pool.materials);
    expect(runeTotal).toBe(pool.runeBoxes);
    const w = await t.db.guildBossWeek.findUniqueOrThrow({
      where: { guildId_week: { guildId, week } },
    });
    expect(w.closedAt).not.toBeNull();
    expect(w.settledAt).not.toBeNull();

    // reruns pay nothing more: the job, a forced rerun of a "crashed" settlement, a direct call
    const snapshot = await t.db.player.findMany({
      where: { accountId: { in: members.map((m) => m.accountId) } },
      orderBy: { accountId: 'asc' },
    });
    expect((await t.app.rune.guildBossWeekly.tick()).settled).toEqual([]);
    await t.db.guildBossWeek.update({
      where: { guildId_week: { guildId, week } },
      data: { settledAt: null },
    });
    const rerun = await t.app.rune.guildBossWeekly.tick();
    expect(rerun.settled.find((r) => r.guildId === guildId)).toMatchObject({
      paid: [],
      skipped: members.length,
    });
    expect((await t.app.rune.guildBoss.settleWeek(guildId, week)).paid).toEqual([]);
    const after = await t.db.player.findMany({
      where: { accountId: { in: members.map((m) => m.accountId) } },
      orderBy: { accountId: 'asc' },
    });
    expect(after.map((p) => [p.stateVersion, p.materials, p.runes])).toEqual(
      snapshot.map((p) => [p.stateVersion, p.materials, p.runes]),
    );
    expect(await t.db.guildBossReward.count({ where: { guildId, week } })).toBe(members.length);

    // the status shows the reward; the new week starts with a fresh pool
    const st = await call(t, members[4] as Session, 'GET', `/v1/guilds/${guildId}/boss`);
    const sb = st.json<{ pool: Pool; lastReward: { week: string } | null; attemptsLeft: number }>();
    expect(sb.lastReward?.week).toBe(week);
    expect(sb.pool).toMatchObject({ stage: 0, totalDamage: 0, week: '2027-W01' });
    expect(sb.attemptsLeft).toBe(3);
    // each attacker got a weekly notice written with the reward
    const me4 = (await call(t, members[4] as Session, 'GET', '/v1/me')).json<{
      notices: { kind: string; data: Record<string, unknown> }[];
    }>();
    const weekly = me4.notices.find((n) => n.kind === 'guild_boss_weekly');
    expect(weekly?.data).toMatchObject({ week, guildId, defeats: 1, attackers: members.length });
    expect(weekly?.data['rank']).toEqual(expect.any(Number));
    expect(weekly?.data['rewards']).toMatchObject({ materials: expect.any(Object) as unknown });
    expect(
      await t.db.notice.count({ where: { kind: 'guild_boss_weekly' } }),
    ).toBeGreaterThanOrEqual(members.length);
    // rollover: the new week's board starts empty; the old week's stays (with a TTL)
    const newBoard = await call(t, leader, 'GET', '/v1/leaderboards/guildboss');
    expect(newBoard.json<{ week: string; entries: { guildId: string }[] }>()).toMatchObject({
      week: '2027-W01',
    });
    expect(
      newBoard.json<{ entries: { guildId: string }[] }>().entries.map((e) => e.guildId),
    ).not.toContain(guildId);
    const oldKey = t.app.rune.guildBoss.leaderboardKey(week);
    expect(await t.redis.ttl(oldKey)).toBeGreaterThan(0);
    const fresh = (await attack(members[4] as Session)).json<Attack>();
    expect(fresh.pool).toMatchObject({ week: '2027-W01', stage: 0, enhanced: false });

    // weekly guild board (GDD 15.2) for the settled week
    const lb = await call(t, leader, 'GET', `/v1/leaderboards/guildboss?week=${week}`);
    const board = lb.json<{ entries: { guildId: string; damage: number }[]; mine: unknown }>();
    expect(board.entries.find((e) => e.guildId === guildId)?.damage).toBe(total);
    expect(board.mine).toMatchObject({ damage: total });
  });
});

describe('M11 verification fixes', () => {
  /** Members' party power and economy as stored (compare identical twins). */
  async function snap(accountId: string) {
    const p = await t.db.player.findUniqueOrThrow({ where: { accountId } });
    const chars = await t.db.character.findMany({
      where: { playerId: accountId },
      orderBy: { slot: 'asc' },
      select: { level: true, xp: true },
    });
    const items = await t.db.item.count({ where: { ownerPlayerId: accountId } });
    return { gold: Number(p.gold), chars, items, lastSettledAt: p.lastSettledAt.getTime() };
  }

  /** Same party, same rng, same settle time: settlements differ only by the guild bonus. */
  async function twins(ids: string[]): Promise<void> {
    await t.db.player.updateMany({
      where: { accountId: { in: ids } },
      data: { lastSettledAt: new Date(t.clock.t), rngState: 12_345n, legendaryPity: 0 },
    });
  }

  async function settleNow(s: Session) {
    return ok<{ summary: { xp: number; gold: number; guildBonus: Record<string, number> } }>(
      s,
      '/v1/idle/settle',
    );
  }

  /** A level-3 guild with every tech at max level. */
  async function maxTechGuild(L: Session): Promise<Detail> {
    const g = await createGuild(L);
    const url = (p: string): string => `/v1/guilds/${g.id}/${p}`;
    await grant(t, L.accountId, { materials: { guildCoin: 200_000 } });
    await ok(L, url('donate'), { currency: 'guildCoin', amount: 200_000 });
    await ok(L, url('level-up'));
    await ok(L, url('level-up'));
    let last = g;
    for (const tech of t.game.data.online.guild.techs) {
      for (let i = 0; i < tech.levels.length; i++) {
        last = (await ok(L, url('tech'), { techId: tech.id })).guild as Detail;
      }
    }
    return last;
  }

  it('joining right before a settlement gives no bonus for the time before the join', async () => {
    const L = await founder();
    const g = await maxTechGuild(L);
    const E = await founder(30, 0);
    const C = await founder(30, 0);
    await twins([E.accountId, C.accountId]);
    t.clock.advance(6 * 3600);
    const we = await WsClient.connect(t, E);
    clients.push(we);
    await ok(E, `/v1/guilds/${g.id}/apply`);
    await ok(L, `/v1/guilds/${g.id}/approve`, { accountId: E.accountId }); // settles E first
    // the side-effect settlement tells E's client to reload /me
    await we.waitFor('state.invalidate', (d) => d['reason'] === 'guild.membership');
    await settleNow(C);
    const [se, sc] = [await snap(E.accountId), await snap(C.accountId)];
    expect(se.lastSettledAt).toBe(t.clock.t);
    expect(se).toEqual(sc);

    // from the join on the bonus applies
    await twins([E.accountId, C.accountId]);
    t.clock.advance(6 * 3600);
    const [re, rc] = [await settleNow(E), await settleNow(C)];
    expect(re.summary.xp).toBeGreaterThan(rc.summary.xp);
    expect(re.summary.gold).toBeGreaterThan(rc.summary.gold);
    // the applied bonus is reported (max techs: xp 6 %, gold 6 %, max hp 6 %)
    expect(re.summary.guildBonus).toEqual({ xpGain: 6, goldFind: 6, maxHp: 6 });
    expect(rc.summary.guildBonus).toEqual({});
  });

  it('a kicked or leaving member keeps the bonus for the time before', async () => {
    const L = await founder();
    const g = await maxTechGuild(L);
    const [K, Q, M, N] = await Promise.all([1, 2, 3, 4].map(() => founder(30, 0)));
    for (const s of [K, Q, M] as Session[]) await join(s, g.id, L);
    await twins([K, Q, M, N].map((s) => (s as Session).accountId));
    t.clock.advance(6 * 3600);
    await ok(L, `/v1/guilds/${g.id}/kick`, { accountId: K?.accountId }); // settles K first
    await ok(Q as Session, `/v1/guilds/${g.id}/leave`); // settles Q first
    await settleNow(M as Session);
    await settleNow(N as Session);
    const [sk, sq, sm, sn] = await Promise.all(
      [K, Q, M, N].map((s) => snap((s as Session).accountId)),
    );
    expect(sk).toEqual(sm);
    expect(sq).toEqual(sm);
    expect(sm).not.toEqual(sn); // the bonus did count
  });

  it('a tech upgrade applies only to settlement periods starting after it', async () => {
    const L = await founder();
    const g = await createGuild(L);
    const [M, N] = await Promise.all([founder(30, 0), founder(30, 0)]);
    await join(M as Session, g.id, L);
    await grant(t, L.accountId, { materials: { guildCoin: 10_000 } });
    await ok(L, `/v1/guilds/${g.id}/donate`, { currency: 'guildCoin', amount: 10_000 });
    await twins([M, N].map((s) => (s as Session).accountId));
    t.clock.advance(3600);
    await ok(L, `/v1/guilds/${g.id}/tech`, { techId: 'caravan_lore' });
    t.clock.advance(3600);
    const [a1, b1] = [await settleNow(M as Session), await settleNow(N as Session)];
    expect([a1.summary.xp, a1.summary.gold]).toEqual([b1.summary.xp, b1.summary.gold]);
    expect(await snap((M as Session).accountId)).toEqual(await snap((N as Session).accountId));
    // the next period (started after the upgrade) has it
    const m = (M as Session).accountId;
    const since = (await snap(m)).lastSettledAt;
    const st = await loadIdleState(t.db, t.game.data, m, since);
    expect(st.guildEffects).toEqual([{ kind: 'economy', stat: 'xpGain', value: 0.02 }]);
    expect((await loadIdleState(t.db, t.game.data, m, since - 7200_000)).guildEffects).toEqual([]);
  });

  it('funds and contribution go past 2^31 (BIGINT)', async () => {
    const L = await founder();
    const g = await createGuild(L);
    await grant(t, L.accountId, { materials: { guildCoin: 3_000_000_000 } });
    let d: Action | undefined;
    for (let i = 0; i < 3; i++) {
      d = await ok(L, `/v1/guilds/${g.id}/donate`, { currency: 'guildCoin', amount: 1e9 });
    }
    expect(d?.guild?.funds).toBe(3e9);
    expect(d?.guild?.members[0]?.contribution).toBe(3e9);
    const up = await ok(L, `/v1/guilds/${g.id}/level-up`);
    expect(up.guild?.funds).toBe(3e9 - 3000);
  });

  it('guild names are unique after NFKC + lower-case; the display name is kept', async () => {
    const A = await founder();
    const B = await founder();
    const u = uniq();
    const full = `Ａｄｍ${u}`;
    const g = await createGuild(A, full);
    expect(g.name).toBe(full);
    expect(errorCode(await post(B, '/v1/guilds', { name: `adm${u}` }))).toBe('GUILD_NAME_TAKEN');
    const list = await call(t, B, 'GET', `/v1/guilds?q=${encodeURIComponent(`ADM${u}`)}`);
    expect(list.json<{ guilds: { id: string }[] }>().guilds.map((x) => x.id)).toEqual([g.id]);
  });

  it('apply / withdraw are rate limited; only officers+ and the applicant hear of them', async () => {
    const L = await founder();
    const g = await createGuild(L);
    const [M, A] = await Promise.all([founder(30, 0), founder(30, 0)]);
    await join(M as Session, g.id, L);
    const [wl, wm] = await Promise.all([L, M as Session].map((s) => WsClient.connect(t, s)));
    clients.push(wl as WsClient, wm as WsClient);
    const url = (p: string): string => `/v1/guilds/${g.id}/${p}`;
    for (let i = 0; i < 5; i++) {
      await ok(A as Session, url('apply'));
      await ok(A as Session, url('withdraw'));
    }
    expect(errorCode(await post(A as Session, url('apply')))).toBe('RATE_LIMITED');
    await wl?.waitFor('guild.update', (d) => d['reason'] === 'application_withdrawn');
    await settleBus();
    const reasons = (wm as WsClient).all('guild.update').map((m) => m.data['reason']);
    expect(reasons).not.toContain('application');
    expect(reasons).not.toContain('application_withdrawn');
    // ordinary members do not see applicants
    t.clock.advance(601);
    await ok(A as Session, url('apply'));
    const seen = await call(t, M as Session, 'GET', `/v1/guilds/${g.id}`);
    expect(seen.json<Detail>().applications).toEqual([]);
  });
});

describe('guild boss pool headcount', () => {
  it('members rotated through free slots keep their share (distinct attackers count)', async () => {
    const data = t.game.data;
    const leader = await founder();
    const guildId = (await createGuild(leader)).id;
    const url = `/v1/guilds/${guildId}/boss`;
    const first = await founder(40, 0);
    await join(first, guildId, leader);
    const a1 = await ok<Attack>(leader, `${url}/attack`);
    expect(a1.pool.poolMax).toBe(guildBossHp(data, 1, 2));
    const a2 = await ok<Attack>(first, `${url}/attack`);
    expect(a2.pool.poolMax).toBe(guildBossHp(data, 1, 2));
    // `first` leaves, a fresh account takes the slot: still 2 members, 3 attackers
    await ok(first, `/v1/guilds/${guildId}/leave`);
    const second = await founder(40, 0);
    await join(second, guildId, leader);
    // the status page already shows the pool the next attack will use (2 members, 2 attackers)
    const st = (await call(t, leader, 'GET', url)).json<{ pool: { poolMax: number } }>();
    expect(st.pool.poolMax).toBe(guildBossHp(data, 1, 2));
    const a3 = await ok<Attack>(second, `${url}/attack`);
    expect(a3.pool.poolMax).toBe(guildBossHp(data, 1, 3));
    const damage = a1.damage + a2.damage + a3.damage;
    expect(a3.pool.poolRemaining).toBe(guildBossHp(data, 1, 3) - damage);
    const after = (await call(t, leader, 'GET', url)).json<{ pool: { poolMax: number } }>();
    expect(after.pool.poolMax).toBe(guildBossHp(data, 1, 3));
  });
});
