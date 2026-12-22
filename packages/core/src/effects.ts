// collectEffects (GDD 8): flattens equipment effects, soul cards, account bonus effects,
// passive skills, active buffs and skill runes into one EffectSet. Attribute-threshold
// passives are added by computeStats, because they depend on the final attributes.
// Active skills' own effects fire on cast (M3 combat) and are not collected here.
import type { Character } from './character.js';
import type { GameData } from './data.js';
import { addEffect, addEffects, emptyEffectSet, type EffectSet } from './effectSet.js';
import type { AttributeId, CardEntry } from './item.js';
import type { Effect, Rune } from './schemas.js';

export function collectEffects(ch: Character, data: GameData): EffectSet {
  const out = emptyEffectSet();
  for (const [slot, item] of Object.entries(ch.equipment)) {
    addEffects(out, item.effects, 1, `item:${slot}`);
    for (const entry of item.cards ?? []) {
      addEffects(out, cardEntryEffects(data, entry), 1, `card:${entry.id}`);
    }
  }
  addEffects(out, ch.bonusEffects, 1, 'book');
  for (const [skillId, lv] of Object.entries(ch.skills)) {
    const sk = data.skills.get(skillId);
    if (lv > 0 && sk?.kind === 'passive') addEffects(out, sk.effects, lv, `skill:${skillId}`);
  }
  for (const buff of ch.buffs) addEffect(out, buff.effect, buff.level, `buff:${buff.source}`);
  for (const [skillId, ids] of Object.entries(ch.skillRunes)) {
    const runes = ids.map((id) => data.runes.get(id)).filter((r): r is Rune => r !== undefined);
    if (runes.length > 0) out.skillRunes[skillId] = runes;
  }
  return out;
}

/**
 * Adds every attribute passive whose threshold the final attributes reach (>=).
 * Returns the active passive ids, in data order.
 */
export function addAttributePassives(
  set: EffectSet,
  attrs: Readonly<Record<AttributeId, number>>,
  data: GameData,
): string[] {
  const active: string[] = [];
  for (const [id, ap] of data.attributePassives) {
    if (attrs[ap.attribute] >= ap.threshold) {
      addEffects(set, ap.effects, 1, `threshold:${id}`);
      active.push(id);
    }
  }
  return active;
}

/** Effects of one socketed card; gold cards are scaled by loot.cards.goldMultiplier. */
export function cardEntryEffects(data: GameData, entry: CardEntry): Effect[] {
  const effects = data.cards.get(entry.id)?.effects ?? [];
  if (entry.gold !== true) return [...effects];
  const m = data.loot.cards.goldMultiplier;
  return effects.map((e) => scaleEffect(e, m));
}

/**
 * Multiplies positive `value` / `multiplier` numbers (and positive Scaling base / perLevel)
 * anywhere in the effect, and numeric trigger `chance` (capped at 1). Penalties (values
 * <= 0) are not amplified. Returns a new effect.
 */
export function scaleEffect(effect: Effect, m: number): Effect {
  return scaleAny(effect, m) as Effect;
}

function scaleAny(v: unknown, m: number): unknown {
  if (Array.isArray(v)) return v.map((x: unknown) => scaleAny(x, m));
  if (typeof v !== 'object' || v === null) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'value' || k === 'multiplier') out[k] = scaleNumber(x, m);
    else if (k === 'chance' && typeof x === 'number') out[k] = Math.min(1, x * m);
    else out[k] = scaleAny(x, m);
  }
  return out;
}

function scaleNumber(x: unknown, m: number): unknown {
  const pos = (n: number): number => (n > 0 ? n * m : n);
  if (typeof x === 'number') return pos(x);
  if (typeof x === 'object' && x !== null && !Array.isArray(x)) {
    const out: Record<string, unknown> = { ...x };
    for (const k of ['base', 'perLevel']) {
      const n = out[k];
      if (typeof n === 'number') out[k] = pos(n);
    }
    return out;
  }
  return x;
}
