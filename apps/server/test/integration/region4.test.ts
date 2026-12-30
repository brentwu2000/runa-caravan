// ROADMAP M21: region 4 (fogharbor). fogharbor_1 opens after redsand_nest at Lv 45; the
// fourth MVP (abyssal_angler on fogharbor_temple) is scheduled, reaches two online accounts
// and each challenges it once; its weekly board is listed. The demo build
// (online.content.demo) keeps the region closed: MAP_GATED on entry and challenge, no angler
// in the schedule or the board list.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, fnv1a64Hex, parseGameData } from '@rune/core';
import { CORE_DATA_DIR, type LoadedGameData } from '../../src/gameData.js';
import { boostParty } from './fixtures.js';
import {
  call,
  createTestApp,
  errorCode,
  guest,
  WsClient,
  type Session,
  type TestApp,
} from './helpers.js';

const FOG_MAPS = ['fogharbor_1', 'fogharbor_2', 'fogharbor_temple'];

function demoGame(): LoadedGameData {
  const files: Record<string, unknown> = {};
  for (const name of readdirSync(CORE_DATA_DIR)
    .filter((n) => n.endsWith('.json'))
    .sort()) {
    files[name] = JSON.parse(readFileSync(join(CORE_DATA_DIR, name), 'utf8'));
  }
  (files['online.json'] as { content: { demo: boolean } }).content.demo = true;
  const { data, errors } = parseGameData(files);
  if (data === null) throw new Error(errors.join('\n'));
  return { data, version: fnv1a64Hex(canonicalJson(files)) };
}

let t: TestApp;
let demo: TestApp;

async function closeOpenEvents(app: TestApp): Promise<void> {
  // MVP events share the database across test files: leave none open
  await app.db.mvpEvent.updateMany({
    where: { closedAt: null },
    data: { closedAt: new Date(app.clock.t) },
  });
}

beforeAll(async () => {
  t = await createTestApp({ keyPrefix: `t-${randomUUID()}:` });
  demo = await createTestApp({ keyPrefix: `t-${randomUUID()}:`, game: demoGame() });
  await closeOpenEvents(t);
  await t.app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  await closeOpenEvents(t);
  await t.close();
  await demo.close();
});

async function settleNow(app: TestApp, s: Session): Promise<void> {
  app.clock.advance(15);
  const res = await call(app, s, 'POST', '/v1/idle/settle');
  expect(res.statusCode, res.body).toBe(200);
}

async function unlocked(app: TestApp, s: Session): Promise<string[]> {
  const p = await app.db.player.findUniqueOrThrow({ where: { accountId: s.accountId } });
  return p.unlockedMaps as string[];
}

describe('fogharbor unlocking', () => {
  it('opens fogharbor_1 after redsand_nest at Lv 45, then the chain by level', async () => {
    const s = await guest(t);
    await boostParty(t, s.accountId, 44);
    await settleNow(t, s);
    expect(await unlocked(t, s)).toContain('redsand_nest');
    expect(await unlocked(t, s)).not.toContain('fogharbor_1');
    const locked = await call(t, s, 'POST', '/v1/idle/map', { mapId: 'fogharbor_1' });
    expect(locked.statusCode).toBe(403);
    expect(errorCode(locked)).toBe('MAP_LOCKED');

    await boostParty(t, s.accountId, 45);
    await settleNow(t, s);
    expect(await unlocked(t, s)).toContain('fogharbor_1');
    expect(await unlocked(t, s)).not.toContain('fogharbor_2');
    const ok = await call(t, s, 'POST', '/v1/idle/map', { mapId: 'fogharbor_1' });
    expect(ok.statusCode, ok.body).toBe(200);
    await settleNow(t, s);

    await boostParty(t, s.accountId, 55);
    expect(await unlocked(t, s)).toEqual(expect.arrayContaining(FOG_MAPS));
    const temple = await call(t, s, 'POST', '/v1/idle/map', { mapId: 'fogharbor_temple' });
    expect(temple.statusCode, temple.body).toBe(200);
    await settleNow(t, s);
  });

  it('the demo build never opens fogharbor and answers 409 MAP_GATED', async () => {
    const s = await guest(demo);
    await boostParty(demo, s.accountId, 60);
    await settleNow(demo, s);
    const open = await unlocked(demo, s);
    for (const id of FOG_MAPS) {
      expect(open).not.toContain(id);
      const res = await call(demo, s, 'POST', '/v1/idle/map', { mapId: id });
      expect(res.statusCode, id).toBe(409);
      expect(errorCode(res)).toBe('MAP_GATED');
    }
  });
});

describe('abyssal_angler (fourth MVP)', () => {
  it('is scheduled with the other three and has its own weekly board', async () => {
    const first = await t.app.rune.mvpScheduler.tick();
    expect(first.ran).toBe(true);
    const next = await t.app.rune.mvpScheduler.nextSpawns();
    // (M22 adds skylibrary_vault / nameless_codex: see region5.test.ts)
    expect(next.map((n) => [n.mapId, n.mvpId])).toEqual(
      expect.arrayContaining([
        ['fogharbor_temple', 'abyssal_angler'],
        ['mossgrove_hollow', 'ancient_mossking'],
        ['redsand_nest', 'sand_whale_saha'],
        ['wheatfield_cellar', 'great_mochi'],
      ]),
    );
    const s = await guest(t);
    const list = (await call(t, s, 'GET', '/v1/leaderboards')).json<{ boards: string[] }>();
    expect(list.boards).toContain('mvp/abyssal_angler');
    const board = await call(t, s, 'GET', '/v1/leaderboards/mvp/abyssal_angler');
    expect(board.statusCode, board.body).toBe(200);
  });

  it('two online accounts both get the spawn and each challenges once; the script has the cues', async () => {
    const a = await guest(t);
    const b = await guest(t);
    const low = await guest(t);
    await boostParty(t, a.accountId, 60);
    await boostParty(t, b.accountId, 60);
    await boostParty(t, low.accountId, 50);
    const wa = await WsClient.connect(t, a);
    const wb = await WsClient.connect(t, b);
    try {
      const eventId = await t.app.rune.mvpScheduler.spawn('fogharbor_temple');
      expect(eventId).not.toBeNull();
      const sa = await wa.waitFor('mvp.spawn', (d) => d['mapId'] === 'fogharbor_temple');
      const sb = await wb.waitFor('mvp.spawn', (d) => d['mapId'] === 'fogharbor_temple');
      expect(sa.data).toEqual(sb.data);
      expect(sa.data).toMatchObject({ mvpId: 'abyssal_angler', eventId });

      const [ra, rb] = await Promise.all([
        call(t, a, 'POST', '/v1/mvp/challenge', { eventId }),
        call(t, b, 'POST', '/v1/mvp/challenge', { eventId }),
      ]);
      for (const r of [ra, rb]) {
        expect(r.statusCode, r.body).toBe(200);
        const body = r.json<{
          eventId: string;
          seconds: number;
          damage: number;
          script: { kind: string; fx?: string }[];
        }>();
        expect(body.eventId).toBe(eventId);
        expect(body.seconds).toBeGreaterThan(0);
        expect(body.damage).toBeGreaterThan(0);
        // the lure lantern's display cue passes the response schema
        expect(body.script.some((e) => e.kind === 'ability' && e.fx === 'lure')).toBe(true);
      }
      const again = await call(t, a, 'POST', '/v1/mvp/challenge', { eventId });
      expect(errorCode(again)).toBe('MVP_ALREADY_CHALLENGED');
      // fogharbor_temple opens at Lv 55
      const lowRes = await call(t, low, 'POST', '/v1/mvp/challenge', { eventId });
      expect(lowRes.statusCode).toBe(403);
      expect(errorCode(lowRes)).toBe('MAP_LOCKED');
    } finally {
      await wa.close();
      await wb.close();
    }
  });

  it('the demo build leaves the angler out of the schedule and refuses its challenge', async () => {
    expect([...demo.app.rune.mvpScheduler.mvpMaps().keys()]).not.toContain('fogharbor_temple');
    await expect(demo.app.rune.mvpScheduler.spawn('fogharbor_temple')).rejects.toMatchObject({
      code: 'NOT_AN_MVP_MAP',
    });
    const s = await guest(demo);
    const list = (await call(demo, s, 'GET', '/v1/leaderboards')).json<{ boards: string[] }>();
    expect(list.boards).not.toContain('mvp/abyssal_angler');
    await closeOpenEvents(t);
    const id = randomUUID();
    await demo.db.mvpEvent.create({
      data: {
        id,
        mvpId: 'abyssal_angler',
        mapId: 'fogharbor_temple',
        spawnedAt: new Date(demo.clock.t),
        closesAt: new Date(demo.clock.t + 600_000),
      },
    });
    try {
      await boostParty(demo, s.accountId, 60);
      const res = await call(demo, s, 'POST', '/v1/mvp/challenge', { eventId: id });
      expect(res.statusCode).toBe(409);
      expect(errorCode(res)).toBe('MAP_GATED');
    } finally {
      await demo.db.mvpEvent.update({
        where: { id },
        data: { closedAt: new Date(demo.clock.t) },
      });
    }
  });
});
