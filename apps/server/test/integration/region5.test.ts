// ROADMAP M22: region 5 (skylibrary). skylibrary_1 opens after skylibrary_vault at Lv 60; the
// fifth MVP (nameless_codex on skylibrary_vault) is scheduled, reaches two online accounts and
// each challenges it once; its weekly board is listed. The demo build (online.content.demo)
// keeps the region closed: MAP_GATED on entry and challenge, no codex in the schedule or the
// board list.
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

const SKY_MAPS = ['skylibrary_1', 'skylibrary_2', 'skylibrary_vault'];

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

describe('skylibrary unlocking', () => {
  it('opens skylibrary_1 after fogharbor_temple at Lv 60, then the chain by level', async () => {
    const s = await guest(t);
    await boostParty(t, s.accountId, 59);
    await settleNow(t, s);
    expect(await unlocked(t, s)).toContain('fogharbor_temple');
    expect(await unlocked(t, s)).not.toContain('skylibrary_1');
    const locked = await call(t, s, 'POST', '/v1/idle/map', { mapId: 'skylibrary_1' });
    expect(locked.statusCode).toBe(403);
    expect(errorCode(locked)).toBe('MAP_LOCKED');

    await boostParty(t, s.accountId, 60);
    await settleNow(t, s);
    expect(await unlocked(t, s)).toContain('skylibrary_1');
    expect(await unlocked(t, s)).not.toContain('skylibrary_2');
    const ok = await call(t, s, 'POST', '/v1/idle/map', { mapId: 'skylibrary_1' });
    expect(ok.statusCode, ok.body).toBe(200);
    await settleNow(t, s);

    await boostParty(t, s.accountId, 70);
    expect(await unlocked(t, s)).toEqual(expect.arrayContaining(SKY_MAPS));
    const vault = await call(t, s, 'POST', '/v1/idle/map', { mapId: 'skylibrary_vault' });
    expect(vault.statusCode, vault.body).toBe(200);
    await settleNow(t, s);
  });

  it('the demo build never opens skylibrary and answers 409 MAP_GATED', async () => {
    const s = await guest(demo);
    await boostParty(demo, s.accountId, 75);
    await settleNow(demo, s);
    const open = await unlocked(demo, s);
    for (const id of SKY_MAPS) {
      expect(open).not.toContain(id);
      const res = await call(demo, s, 'POST', '/v1/idle/map', { mapId: id });
      expect(res.statusCode, id).toBe(409);
      expect(errorCode(res)).toBe('MAP_GATED');
    }
  });
});

describe('nameless_codex (fifth MVP)', () => {
  it('is scheduled with the other four and has its own weekly board', async () => {
    const first = await t.app.rune.mvpScheduler.tick();
    expect(first.ran).toBe(true);
    const next = await t.app.rune.mvpScheduler.nextSpawns();
    expect(next.map((n) => [n.mapId, n.mvpId]).sort()).toEqual([
      ['fogharbor_temple', 'abyssal_angler'],
      // (M25 adds the sixth: see region6.test.ts)
      ['frostfang_ossuary', 'hrimthurs_king'],
      ['mossgrove_hollow', 'ancient_mossking'],
      ['redsand_nest', 'sand_whale_saha'],
      ['skylibrary_vault', 'nameless_codex'],
      ['wheatfield_cellar', 'great_mochi'],
    ]);
    const s = await guest(t);
    const list = (await call(t, s, 'GET', '/v1/leaderboards')).json<{ boards: string[] }>();
    expect(list.boards).toContain('mvp/nameless_codex');
    const board = await call(t, s, 'GET', '/v1/leaderboards/mvp/nameless_codex');
    expect(board.statusCode, board.body).toBe(200);
  });

  it('two online accounts both get the spawn and each challenges once; the script has the cues', async () => {
    const a = await guest(t);
    const b = await guest(t);
    const low = await guest(t);
    await boostParty(t, a.accountId, 75);
    await boostParty(t, b.accountId, 75);
    await boostParty(t, low.accountId, 65);
    const wa = await WsClient.connect(t, a);
    const wb = await WsClient.connect(t, b);
    try {
      const eventId = await t.app.rune.mvpScheduler.spawn('skylibrary_vault');
      expect(eventId).not.toBeNull();
      const sa = await wa.waitFor('mvp.spawn', (d) => d['mapId'] === 'skylibrary_vault');
      const sb = await wb.waitFor('mvp.spawn', (d) => d['mapId'] === 'skylibrary_vault');
      expect(sa.data).toEqual(sb.data);
      expect(sa.data).toMatchObject({ mvpId: 'nameless_codex', eventId });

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
        // the page-turn display cue passes the response schema
        expect(body.script.some((e) => e.kind === 'ability' && e.fx === 'page_turn')).toBe(true);
      }
      const again = await call(t, a, 'POST', '/v1/mvp/challenge', { eventId });
      expect(errorCode(again)).toBe('MVP_ALREADY_CHALLENGED');
      // skylibrary_vault opens at Lv 70
      const lowRes = await call(t, low, 'POST', '/v1/mvp/challenge', { eventId });
      expect(lowRes.statusCode).toBe(403);
      expect(errorCode(lowRes)).toBe('MAP_LOCKED');
    } finally {
      await wa.close();
      await wb.close();
    }
  });

  it('the demo build leaves the codex out of the schedule and refuses its challenge', async () => {
    expect([...demo.app.rune.mvpScheduler.mvpMaps().keys()]).not.toContain('skylibrary_vault');
    await expect(demo.app.rune.mvpScheduler.spawn('skylibrary_vault')).rejects.toMatchObject({
      code: 'NOT_AN_MVP_MAP',
    });
    const s = await guest(demo);
    const list = (await call(demo, s, 'GET', '/v1/leaderboards')).json<{ boards: string[] }>();
    expect(list.boards).not.toContain('mvp/nameless_codex');
    await closeOpenEvents(t);
    const id = randomUUID();
    await demo.db.mvpEvent.create({
      data: {
        id,
        mvpId: 'nameless_codex',
        mapId: 'skylibrary_vault',
        spawnedAt: new Date(demo.clock.t),
        closesAt: new Date(demo.clock.t + 600_000),
      },
    });
    try {
      await boostParty(demo, s.accountId, 75);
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
