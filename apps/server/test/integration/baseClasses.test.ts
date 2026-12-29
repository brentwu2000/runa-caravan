// ROADMAP M18: class change into cleric / shadowstep / artificer (class starter weapon,
// /me, settlement and the one-click compare with the new classes) and content gating:
// with online.content.demo on, the post_demo classes answer 409 CLASS_GATED.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, fnv1a64Hex, parseGameData } from '@rune/core';
import { CORE_DATA_DIR, type LoadedGameData } from '../../src/gameData.js';
import { boostParty, grant } from './fixtures.js';
import { call, createTestApp, errorCode, guest, type Session, type TestApp } from './helpers.js';

interface Member {
  id: string;
  classId: string;
  level: number;
  skills: Record<string, number>;
  skillBar: string[];
  equipment: { id: string; slot: string; baseId: string }[];
}
interface Me {
  party: Member[];
  bag: { id: string; baseId: string }[];
}

/** The real data with online.content.demo switched on (the demo build). */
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

/** A guest whose three recruits are level 10 (ready for a class change). */
async function veteran(app: TestApp): Promise<Session> {
  const s = await guest(app);
  await settle(app, s);
  await boostParty(app, s.accountId, 10, ['recruit', 'recruit', 'recruit']);
  await settle(app, s);
  return s;
}

describe('M18 class change', () => {
  it('promotes recruits into the three new classes with their starter weapons', async () => {
    const s = await veteran(t);
    const party = (await me(t, s)).party;
    const want: [string, string][] = [
      ['cleric', 'staff_1'],
      ['shadowstep', 'sword_1'],
      ['artificer', 'bow_1'],
    ];
    for (const [i, [classId, weapon]] of want.entries()) {
      const res = await call(t, s, 'POST', '/v1/party/class-change', {
        characterId: party[i]?.id,
        classId,
      });
      expect(res.statusCode, res.body).toBe(200);
      const r = res.json<{ character: Member; grantedItemIds: string[] }>();
      expect(r.character.classId).toBe(classId);
      expect(r.grantedItemIds).toHaveLength(1);
      const kit = r.grantedItemIds[0] ?? '';
      // shadowstep keeps the recruit's sword equipped: its starter sword goes to the bag
      const equipped = r.character.equipment.find((e) => e.slot === 'weapon');
      if (classId === 'shadowstep') {
        expect(equipped?.id).toBe(party[i]?.equipment[0]?.id);
        expect((await me(t, s)).bag.find((b) => b.id === kit)?.baseId).toBe(weapon);
      } else {
        expect([equipped?.id, equipped?.baseId]).toEqual([kit, weapon]);
      }
      // auto build re-spreads the points into the new class's skills
      const own = Object.keys(r.character.skills);
      expect(own.length).toBeGreaterThan(0);
      expect(r.character.skillBar.length).toBeGreaterThan(0);
    }
    const after = await me(t, s);
    expect(after.party.map((c) => c.classId)).toEqual(['cleric', 'shadowstep', 'artificer']);
    // the new party idles: settlement runs on the new skills (turret, heals, poison)
    await settle(t, s, 600);
    expect((await me(t, s)).party.every((c) => c.level >= 10)).toBe(true);
  });

  it('one-click compare works for a new class member', async () => {
    const s = await veteran(t);
    const ch = (await me(t, s)).party[0];
    const cc = await call(t, s, 'POST', '/v1/party/class-change', {
      characterId: ch?.id,
      classId: 'artificer',
    });
    expect(cc.statusCode, cc.body).toBe(200);
    const [bow] = await grant(t, s.accountId, {
      items: [{ baseId: 'bow_10', rarity: 'rare', ilvl: 10 }],
    });
    await settle(t, s);
    const res = await call(
      t,
      s,
      'POST',
      '/v1/sim/preview',
      { characterId: ch?.id, itemId: bow },
      null,
    );
    expect(res.statusCode, res.body).toBe(200);
    const p = res.json<{ dpsBefore: number; dpsAfter: number }>();
    expect(p.dpsBefore).toBeGreaterThan(0);
    expect(p.dpsAfter).toBeGreaterThan(p.dpsBefore);
  });
});

describe('content gating (online.content.demo)', () => {
  it('the demo build refuses the post_demo classes with 409 CLASS_GATED', async () => {
    const s = await veteran(demo);
    const ch = (await me(demo, s)).party[0];
    for (const classId of ['cleric', 'shadowstep', 'artificer']) {
      const res = await call(demo, s, 'POST', '/v1/party/class-change', {
        characterId: ch?.id,
        classId,
      });
      expect(res.statusCode, classId).toBe(409);
      expect(errorCode(res)).toBe('CLASS_GATED');
    }
    const ok = await call(demo, s, 'POST', '/v1/party/class-change', {
      characterId: ch?.id,
      classId: 'blade_guard',
    });
    expect(ok.statusCode, ok.body).toBe(200);
  });
});
