// ROADMAP M20: promotion into the first advanced classes through POST /v1/party/class-change
// (Lv 50, base class match, build kept + promotionSkillPoints, no starter items, /me
// `promotable`, Idempotency-Key replay) and content gating: with online.content.demo on, the
// post_demo advanced classes answer 409 CLASS_GATED.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, fnv1a64Hex, parseGameData } from '@rune/core';
import { CORE_DATA_DIR, type LoadedGameData } from '../../src/gameData.js';
import { boostParty } from './fixtures.js';
import type { LightMyRequestResponse } from 'fastify';
import { call, createTestApp, errorCode, guest, type Session, type TestApp } from './helpers.js';

interface Member {
  id: string;
  classId: string;
  level: number;
  xp: number;
  allocated: Record<string, number>;
  skills: Record<string, number>;
  skillBar: string[];
  skillPoints: number;
  promotable: string[];
  equipment: { id: string; slot: string; baseId: string }[];
}
interface Me {
  party: Member[];
  bag: { id: string; baseId: string }[];
}
interface ClassChange {
  character: Member;
  grantedItemIds: string[];
  unequippedItemIds: string[];
  pointsReset: boolean;
}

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

beforeAll(async () => {
  t = await createTestApp({ mergeMs: 100 });
  demo = await createTestApp({ mergeMs: 100, game: demoGame() });
});
afterAll(async () => {
  await t.close();
  await demo.close();
});

async function me(app: TestApp, s: Session): Promise<Me> {
  const res = await call(app, s, 'GET', '/v1/me');
  expect(res.statusCode).toBe(200);
  return res.json<Me>();
}

async function settle(app: TestApp, s: Session, sec = 15): Promise<void> {
  app.clock.advance(sec);
  const res = await call(app, s, 'POST', '/v1/idle/settle');
  expect(res.statusCode, res.body).toBe(200);
}

/** A guest whose party is blade_guard / arcanist / ranger at `level`. */
async function veteran(app: TestApp, level: number): Promise<Session> {
  const s = await guest(app);
  await settle(app, s);
  await boostParty(app, s.accountId, level, ['blade_guard', 'arcanist', 'ranger']);
  await settle(app, s);
  return s;
}

async function change(
  app: TestApp,
  s: Session,
  characterId: string | undefined,
  classId: string,
  key?: string,
): Promise<LightMyRequestResponse> {
  return call(app, s, 'POST', '/v1/party/class-change', { characterId, classId }, key);
}

describe('M20 promotion', () => {
  it('Lv 49 is too low; /me lists nothing to promote to', async () => {
    const s = await veteran(t, 49);
    const party = (await me(t, s)).party;
    expect(party.every((c) => c.promotable.length === 0)).toBe(true);
    const res = await change(t, s, party[0]?.id, 'blood_berserker');
    expect(res.statusCode).toBe(409);
    expect(errorCode(res)).toBe('LEVEL_TOO_LOW');
  });

  it('promotes Lv 50 members, keeping level, build and gear, adding the bonus points', async () => {
    const s = await veteran(t, 50);
    const party = (await me(t, s)).party;
    expect(party.map((c) => c.promotable)).toEqual([
      ['blood_berserker', 'oathshield'],
      ['elementalist', 'chronomancer'],
      ['hawkeye', 'trapper'],
    ]);
    const bonus = t.game.data.classes.get('hawkeye')?.promotionSkillPoints ?? 0;
    expect(bonus).toBeGreaterThan(0);
    const want = ['oathshield', 'elementalist', 'hawkeye'];
    for (const [i, classId] of want.entries()) {
      const before = party[i];
      const res = await change(t, s, before?.id, classId);
      expect(res.statusCode, res.body).toBe(200);
      const r = res.json<ClassChange>();
      expect(r.character.classId).toBe(classId);
      expect(r.character.level).toBe(50);
      expect(r.character.xp).toBe(before?.xp);
      expect(r.character.allocated).toEqual(before?.allocated);
      expect(r.pointsReset).toBe(false);
      expect(r.grantedItemIds).toEqual([]);
      // gear the base class could use stays on (advanced classes share its weapon types);
      // only leftovers from the fixture (recruit sword on the arcanist) go to the bag
      const cls = t.game.data.classes.get(classId);
      const usable = (baseId: string): boolean => {
        const wt = t.game.data.items.get(baseId)?.weaponType;
        return (
          wt === undefined ||
          (cls?.weaponTypes ?? []).includes(wt) ||
          (cls?.offhandTypes ?? []).includes(wt)
        );
      };
      const kept = (before?.equipment ?? []).filter((e) => usable(e.baseId)).map((e) => e.id);
      // the blade guard's (recruit) sword stays on the oathshield
      if (classId === 'oathshield') expect(kept).toHaveLength(1);
      expect(r.character.equipment.map((e) => e.id).sort()).toEqual(kept.sort());
      expect(r.unequippedItemIds.length).toBe((before?.equipment.length ?? 0) - kept.length);
      // the base skills stay; auto build spends the bonus on the new class's skills
      for (const [sid, lv] of Object.entries(before?.skills ?? {})) {
        expect(r.character.skills[sid], sid).toBe(lv);
      }
      const newPoints = Object.entries(r.character.skills)
        .filter(([sid]) => t.game.data.skills.get(sid)?.classId === classId)
        .reduce((n, [, lv]) => n + lv, 0);
      expect(newPoints).toBe(bonus);
      expect(r.character.skillPoints).toBe(0);
      expect(r.character.promotable).toEqual([]);
      // the default bar leads with the advanced class's actives
      expect(t.game.data.skills.get(r.character.skillBar[0] ?? '')?.classId).toBe(classId);
    }
    expect((await me(t, s)).party.map((c) => c.classId)).toEqual(want);
    // the promoted party idles on its new skills
    await settle(t, s, 600);
    expect((await me(t, s)).party.every((c) => c.level >= 50)).toBe(true);
  });

  it('refuses the sibling class, a different branch and a second promotion', async () => {
    const s = await veteran(t, 55);
    const party = (await me(t, s)).party;
    const wrong = await change(t, s, party[0]?.id, 'hawkeye');
    expect(wrong.statusCode).toBe(409);
    expect(errorCode(wrong)).toBe('NOT_NEXT_CLASS');
    expect((await change(t, s, party[0]?.id, 'blood_berserker')).statusCode).toBe(200);
    const again = await change(t, s, party[0]?.id, 'oathshield');
    expect(again.statusCode).toBe(409);
    expect(errorCode(again)).toBe('NOT_NEXT_CLASS');
  });

  it('replays an Idempotency-Key without promoting twice', async () => {
    const s = await veteran(t, 50);
    const id = (await me(t, s)).party[2]?.id;
    const a = await change(t, s, id, 'trapper', 'promo-key-1');
    expect(a.statusCode, a.body).toBe(200);
    const b = await change(t, s, id, 'trapper', 'promo-key-1');
    expect(b.statusCode).toBe(200);
    expect(b.json()).toEqual(a.json());
    expect((await me(t, s)).party[2]?.classId).toBe('trapper');
  });
});

describe('content gating (online.content.demo)', () => {
  it('the demo build refuses the advanced classes with 409 CLASS_GATED', async () => {
    const s = await veteran(demo, 50);
    const party = (await me(demo, s)).party;
    expect(party.every((c) => c.promotable.length === 0)).toBe(true);
    const pairs: [number, string][] = [
      [0, 'blood_berserker'],
      [0, 'oathshield'],
      [1, 'elementalist'],
      [1, 'chronomancer'],
      [2, 'hawkeye'],
      [2, 'trapper'],
    ];
    for (const [i, classId] of pairs) {
      const res = await change(demo, s, party[i]?.id, classId);
      expect(res.statusCode, classId).toBe(409);
      expect(errorCode(res)).toBe('CLASS_GATED');
    }
    expect((await me(demo, s)).party.map((c) => c.classId)).toEqual([
      'blade_guard',
      'arcanist',
      'ranger',
    ]);
  });
});
