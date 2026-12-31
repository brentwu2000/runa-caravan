// ROADMAP M10 acceptance: two guest accounts online at once both get the MVP spawn, each
// challenges and gets its own drops, the first-kill announcement is right (exactly one even
// under concurrent challenges). Two app instances share Redis (pub/sub broadcast, scheduler
// lock) and a clock; clients are real WebSockets on ephemeral ports.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boostParty } from './fixtures.js';
import {
  call,
  createTestApp,
  errorCode,
  guest,
  settleBus,
  WsClient,
  type Clock,
  type Session,
  type TestApp,
} from './helpers.js';

const MAP = 'wheatfield_cellar';
const MVP = 'great_mochi';

interface Challenge {
  eventId: string;
  killed: boolean;
  firstKill: boolean;
  auto: boolean;
  seconds: number;
  damage: number;
  drops: { id: string }[];
  bonusDrops: { id: string }[];
  script: { kind: string }[];
  state: { stateVersion: number; newItems: { id: string }[] };
}

let A: TestApp;
let B: TestApp;
const prefix = `t-${randomUUID()}:`;
let a: Session;
let b: Session;
let wa: WsClient;
let wb: WsClient;
let eventId = '';

beforeAll(async () => {
  A = await createTestApp({ keyPrefix: prefix });
  await A.db.mvpEvent.updateMany({
    where: { closedAt: null },
    data: { closedAt: new Date(A.clock.t) },
  });
  const clock: Clock = A.clock;
  B = await createTestApp({ keyPrefix: prefix, clock });
  await A.app.listen({ host: '127.0.0.1', port: 0 });
  await B.app.listen({ host: '127.0.0.1', port: 0 });
  a = await guest(A);
  b = await guest(B);
  await boostParty(A, a.accountId, 40);
  await boostParty(A, b.accountId, 40);
  wa = await WsClient.connect(A, a);
  wb = await WsClient.connect(B, b);
});
afterAll(async () => {
  // MVP events share the database across test files: leave none open
  await A.db.mvpEvent.updateMany({
    where: { closedAt: null },
    data: { closedAt: new Date(A.clock.t) },
  });
  await wa.close();
  await wb.close();
  await A.close();
  await B.close();
});

describe('MVP scheduler (GDD 6.5)', () => {
  it('spawns on one instance only and every client on every instance gets mvp.spawn', async () => {
    // first pass only schedules the next spawn
    const first = await A.app.rune.mvpScheduler.tick();
    expect(first).toMatchObject({ ran: true, spawned: [] });
    const next = await A.app.rune.mvpScheduler.nextSpawns();
    expect(next.map((n) => n.mapId).sort()).toEqual([
      'fogharbor_temple',
      'frostfang_ossuary',
      'mossgrove_hollow',
      'redsand_nest',
      'skylibrary_vault',
      MAP,
    ]);
    for (const n of next) {
      expect(n.at - A.clock.t).toBeGreaterThanOrEqual(60 * 60_000);
      expect(n.at - A.clock.t).toBeLessThanOrEqual(180 * 60_000);
    }

    A.clock.advance(181 * 60);
    const [ra, rb] = await Promise.all([
      A.app.rune.mvpScheduler.tick(),
      B.app.rune.mvpScheduler.tick(),
    ]);
    // the lock lets one instance run the pass
    expect([ra.ran, rb.ran].filter(Boolean)).toHaveLength(1);
    expect([...ra.spawned, ...rb.spawned]).toHaveLength(6);

    const sa = await wa.waitFor('mvp.spawn', (d) => d['mapId'] === MAP);
    const sb = await wb.waitFor('mvp.spawn', (d) => d['mapId'] === MAP);
    expect(sa.data).toEqual(sb.data);
    expect(sa.data).toMatchObject({
      mvpId: MVP,
      spawnedAt: A.clock.t,
      closesAt: A.clock.t + 600_000,
      firstKill: null,
    });
    eventId = String(sa.data['eventId']);
    // also announced on the system channel
    const sys = await wb.waitFor('chat.message', (d) => d['kind'] === 'mvp.spawn');
    expect(sys.data).toMatchObject({ channel: 'system', senderId: null });

    // a second pass does not spawn again while the window is open
    const again = await A.app.rune.mvpScheduler.tick();
    expect(again.spawned).toEqual([]);

    const cur = await call(A, a, 'GET', '/v1/mvp/current');
    expect(cur.statusCode, cur.body).toBe(200);
    const events = cur.json<{ events: { eventId: string; canChallenge: boolean }[] }>().events;
    expect(events.find((e) => e.eventId === eventId)).toMatchObject({ canChallenge: true });
  });

  it('concurrent challenges: each gets its own drops, exactly one first kill', async () => {
    const extra = await Promise.all([guest(A), guest(A), guest(A)]);
    for (const s of extra) await boostParty(A, s.accountId, 40);
    const all = [a, b, ...extra];
    const res = await Promise.all(
      all.map((s, i) => call(i % 2 === 0 ? A : B, s, 'POST', '/v1/mvp/challenge', { eventId })),
    );
    const bodies = res.map((r) => {
      expect(r.statusCode, r.body).toBe(200);
      return r.json<Challenge>();
    });
    for (const body of bodies) {
      expect(body.killed).toBe(true);
      expect(body.script.some((e) => e.kind === 'spawn')).toBe(true);
    }
    // first kill is decided at window close (earliest kill time), not by commit order
    expect(bodies.every((x) => !x.firstKill && x.bonusDrops.length === 0)).toBe(true);

    // every stored drop belongs to its challenger and is audited
    for (const [i, x] of bodies.entries()) {
      const ids = [...x.drops, ...x.bonusDrops].map((d) => d.id);
      expect(ids.length).toBeGreaterThan(0);
      const rows = await A.db.item.findMany({ where: { id: { in: ids } } });
      expect(rows).toHaveLength(ids.length);
      for (const r of rows) expect(r.ownerPlayerId).toBe(all[i]?.accountId);
      const audits = await A.db.itemAudit.count({
        where: { itemId: { in: ids }, action: 'create', reason: 'mvp_drop' },
      });
      expect(audits).toBe(ids.length);
    }

    await settleBus();
    expect(wa.all('mvp.firstKill')).toHaveLength(0);
    const ev = await A.db.mvpEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(ev.firstKillAccountId).toBeNull();
    expect(await A.db.mvpAttempt.count({ where: { eventId } })).toBe(5);

    // fastest kill leaderboard, ascending seconds
    const lb = await call(A, a, 'GET', `/v1/leaderboards/mvp/${MVP}`);
    expect(lb.statusCode, lb.body).toBe(200);
    const board = lb.json<{ entries: { value: number; accountId: string }[]; me: unknown }>();
    expect(board.entries).toHaveLength(5);
    const secs = board.entries.map((e) => e.value);
    expect(secs).toEqual([...secs].sort((x, y) => x - y));
    expect(board.me).not.toBeNull();
  });

  it('one attempt per appearance; the same key replays; the window closes with top damage', async () => {
    const again = await call(A, a, 'POST', '/v1/mvp/challenge', { eventId });
    expect(again.statusCode).toBe(409);
    expect(errorCode(again)).toBe('MVP_ALREADY_CHALLENGED');

    // idempotent replay of a fresh account's challenge
    const c = await guest(A);
    await boostParty(A, c.accountId, 40);
    const key = randomUUID();
    const r1 = await call(A, c, 'POST', '/v1/mvp/challenge', { eventId }, key);
    const r2 = await call(B, c, 'POST', '/v1/mvp/challenge', { eventId }, key);
    expect(r1.statusCode).toBe(200);
    expect(r2.headers['idempotent-replayed']).toBe('true');
    expect(r2.json()).toEqual(r1.json());

    // unknown event / locked map
    const none = await call(A, a, 'POST', '/v1/mvp/challenge', { eventId: randomUUID() });
    expect(errorCode(none)).toBe('MVP_EVENT_NOT_FOUND');
    const low = await guest(A);
    const locked = await call(A, low, 'POST', '/v1/mvp/challenge', { eventId });
    expect(locked.statusCode).toBe(403);
    expect(errorCode(locked)).toBe('MAP_LOCKED');

    const top = await A.db.mvpAttempt.findFirstOrThrow({
      where: { eventId },
      orderBy: [{ damage: 'desc' }, { seconds: 'asc' }, { at: 'asc' }],
    });
    // expected first kill: earliest attempt time + fight seconds among the kills
    const kills = await A.db.mvpAttempt.findMany({ where: { eventId, killed: true } });
    const killAt = (k: { at: Date; seconds: number }): number => k.at.getTime() + k.seconds * 1000;
    const fk = [...kills].sort(
      (x, y) =>
        killAt(x) - killAt(y) || x.seconds - y.seconds || x.accountId.localeCompare(y.accountId),
    )[0];
    if (fk === undefined) throw new Error('no kill');
    const versions = async (id: string): Promise<number> =>
      (await A.db.player.findUniqueOrThrow({ where: { accountId: id } })).stateVersion;
    const before = await A.db.player.findUniqueOrThrow({ where: { accountId: top.accountId } });
    const fkBefore = await versions(fk.accountId);

    A.clock.advance(601);
    const late = await call(A, b, 'POST', '/v1/mvp/challenge', { eventId });
    expect(errorCode(late)).toBe('MVP_NOT_ACTIVE');
    const closed = await B.app.rune.mvpScheduler.tick();
    expect(closed.closed).toContain(eventId);

    for (const w of [wa, wb]) {
      const end = await w.waitFor('mvp.end', (d) => d['eventId'] === eventId);
      expect(end.data).toMatchObject({
        mvpId: MVP,
        attempts: 6,
        topDamage: { accountId: top.accountId, damage: top.damage },
      });
      expect(end.data['firstKill']).toMatchObject({ accountId: fk.accountId, seconds: fk.seconds });
      const fkMsg = await w.waitFor('mvp.firstKill', (d) => d['eventId'] === eventId);
      expect(fkMsg.data).toMatchObject({ mvpId: MVP, accountId: fk.accountId });
    }
    await wa.waitFor('chat.message', (d) => d['kind'] === 'mvp.topDamage');
    await wa.waitFor('chat.message', (d) => d['kind'] === 'mvp.firstKill');
    await settleBus();
    expect(wa.all('mvp.firstKill')).toHaveLength(1);

    // the first-kill bonus is paid once, with a notice in the winner's /me
    const evFk = await A.db.mvpEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(evFk).toMatchObject({ firstKillAccountId: fk.accountId, firstKillRewarded: true });
    const fkBonus = top.accountId === fk.accountId ? 2 : 1;
    expect(await versions(fk.accountId)).toBe(fkBefore + fkBonus);
    const winnerSession = [a, b].find((x) => x.accountId === fk.accountId);
    if (winnerSession !== undefined) {
      const me = (await call(A, winnerSession, 'GET', '/v1/me')).json<{
        notices: { id: string; kind: string; data: Record<string, unknown> }[];
      }>();
      expect(me.notices.find((x) => x.kind === 'mvp_first_kill')?.data).toMatchObject({
        eventId,
        mvpId: MVP,
      });
    }
    expect(await A.app.rune.mvp.awardFirstKill(eventId)).toBe(false);

    // the top-damage bonus is paid exactly once
    const ev = await A.db.mvpEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(ev).toMatchObject({ topDamageAccountId: top.accountId, topDamageRewarded: true });
    const after = await A.db.player.findUniqueOrThrow({ where: { accountId: top.accountId } });
    expect(after.stateVersion).toBe(before.stateVersion + (top.accountId === fk.accountId ? 2 : 1));
    await A.app.rune.mvp.awardTopDamage(eventId);
    const after2 = await A.db.player.findUniqueOrThrow({ where: { accountId: top.accountId } });
    expect(after2.stateVersion).toBe(after.stateVersion);

    // the next spawn is scheduled again
    const next = await A.app.rune.mvpScheduler.nextSpawns();
    expect(next.find((n) => n.mapId === MAP)?.at).toBeGreaterThan(A.clock.t);
  });

  it('auto-go players are challenged at spawn; a manual request cannot attempt again', async () => {
    const c = await guest(A);
    await boostParty(A, c.accountId, 40);
    const on = await call(A, c, 'POST', '/v1/idle/mvp-auto', { enabled: true });
    expect(on.statusCode).toBe(200);
    const wc = await WsClient.connect(B, c);
    try {
      const id = await A.app.rune.mvpScheduler.spawn(MAP);
      expect(id).not.toBeNull();
      // the auto attempt already ran: a manual request cannot attempt again
      const manual = await call(A, c, 'POST', '/v1/mvp/challenge', { eventId: id });
      expect(manual.statusCode).toBe(409);
      expect(errorCode(manual)).toBe('MVP_ALREADY_CHALLENGED');
      expect(
        await A.db.mvpAttempt.count({ where: { eventId: id ?? '', accountId: c.accountId } }),
      ).toBe(1);

      const result = await wc.waitFor('mvp.result', (d) => d['eventId'] === id);
      expect(result.data).toMatchObject({ mvpId: MVP });
      await wc.waitFor('state.invalidate');

      const cur = await call(A, c, 'GET', '/v1/mvp/current');
      const ev = cur
        .json<{
          events: { eventId: string; canChallenge: boolean; myAttempt: Challenge | null }[];
        }>()
        .events.find((e) => e.eventId === id);
      expect(ev?.canChallenge).toBe(false);
      expect(ev?.myAttempt).toMatchObject({ auto: true, eventId: id });
      expect(ev?.myAttempt?.script.length).toBeGreaterThan(0);

      // a spawn while one is open on the map is refused
      expect(await A.app.rune.mvpScheduler.spawn(MAP)).toBeNull();
    } finally {
      await wc.close();
      await call(A, c, 'POST', '/v1/idle/mvp-auto', { enabled: false });
    }
  });
  it('close waits for an in-flight challenge, so its attempt counts for top damage', async () => {
    await A.db.mvpEvent.updateMany({
      where: { closedAt: null },
      data: { closedAt: new Date(A.clock.t) },
    });
    const id = await A.app.rune.mvpScheduler.spawn(MAP);
    if (id === null) throw new Error('spawn refused');
    A.clock.advance(601);

    // an in-flight challenge: event row held FOR KEY SHARE, as MvpService.challenge does
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let locked = (): void => undefined;
    const hasLock = new Promise<void>((r) => (locked = r));
    const damage = 999_999_999; // above any real fight (auto-go attempts may exist)
    const inflight = A.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM mvp_events WHERE id = ${id}::uuid FOR KEY SHARE`;
        locked();
        await gate;
        await tx.mvpAttempt.create({
          data: {
            eventId: id,
            accountId: a.accountId,
            auto: false,
            killed: false,
            seconds: 180,
            damage,
            at: new Date(A.clock.t),
            result: {},
          },
        });
      },
      { timeout: 20_000 },
    );
    await hasLock;
    let done = false;
    const closing = A.app.rune.mvpScheduler.close(id).then((r) => {
      done = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(done).toBe(false); // blocked on the event row lock
    release();
    await inflight;
    expect(await closing).toBe(true);
    const ev = await A.db.mvpEvent.findUniqueOrThrow({ where: { id } });
    expect(ev).toMatchObject({ topDamageAccountId: a.accountId, topDamage: damage });
    expect(ev.closedAt).not.toBeNull();
    expect(await A.app.rune.mvpScheduler.close(id)).toBe(false);

    // a challenge after the close sees closed_at under its lock
    const late = await call(A, b, 'POST', '/v1/mvp/challenge', { eventId: id });
    expect(errorCode(late)).toBe('MVP_NOT_ACTIVE');
  });

  it('first kill = earliest kill in world time: a later, faster manual kill beats auto-go', async () => {
    await A.db.mvpEvent.updateMany({
      where: { closedAt: null },
      data: { closedAt: new Date(A.clock.t) },
    });
    const id = await A.app.rune.mvpScheduler.spawn(MAP);
    if (id === null) throw new Error('spawn refused');
    await A.db.mvpAttempt.deleteMany({ where: { eventId: id } }); // drop real auto-go attempts
    const t0 = A.clock.t;
    const attempt = (accountId: string, auto: boolean, atSec: number, seconds: number) =>
      A.db.mvpAttempt.create({
        data: {
          eventId: id,
          accountId,
          auto,
          killed: true,
          seconds,
          damage: 1000,
          at: new Date(t0 + atSec * 1000),
          result: {},
        },
      });
    await attempt(a.accountId, true, 0, 100); // auto-go at spawn, kill at 100 s
    await attempt(b.accountId, false, 30, 60); // manual 30 s later, kill at 90 s
    A.clock.advance(601);
    expect(await A.app.rune.mvpScheduler.close(id)).toBe(true);
    const ev = await A.db.mvpEvent.findUniqueOrThrow({ where: { id } });
    expect(ev).toMatchObject({ firstKillAccountId: b.accountId, firstKillSeconds: 60 });
  });
});
