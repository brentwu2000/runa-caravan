// One party member's progression state (GDD 2.1, 2.4, 3.1, 4.1): level / xp, attribute
// points, class, learned skills, rune slots, equipment and active buffs. Plain
// JSON-serializable data (stored by the server) plus pure rule functions. Mutating
// functions change the character in place and return null on success or a stable error code.
import type { GameData } from './data.js';
import type { AttributeId, ItemInstance, SlotId } from './item.js';
import { ATTRIBUTES, type Effect, type Skill } from './schemas.js';

export interface Buff {
  effect: Effect;
  level: number;
  source: string;
  remainingSec: number;
  /** Stack count of a stacking buff (buff action with id + maxStacks); default 1. */
  stacks?: number;
}

export interface Character {
  level: number;
  /** Progress toward the next level (0 at the level cap). */
  xp: number;
  classId: string;
  /** Points spent per attribute, on top of progression.startingAttribute. */
  allocated: Record<AttributeId, number>;
  /** skill id -> learned level. */
  skills: Record<string, number>;
  /** skill id -> rune ids slotted into it. */
  skillRunes: Record<string, string[]>;
  equipment: Partial<Record<SlotId, ItemInstance>>;
  buffs: Buff[];
  /** Account-wide permanent effects (card-book region pages); set by the owner. */
  bonusEffects: Effect[];
  /**
   * Player-chosen auto-cast bar (GDD 4.2), skill ids in slot order (setAutoCast). Unset or
   * empty = the default bar (learned active skills in data order).
   */
  autoCast?: string[];
}

export type CharacterError =
  | 'unknown_attribute'
  | 'invalid_amount'
  | 'not_enough_points'
  | 'unknown_class'
  | 'class_disabled'
  | 'class_gated'
  | 'not_next_class'
  | 'level_too_low'
  | 'unknown_skill'
  | 'wrong_class'
  | 'max_level'
  | 'requires_not_met'
  | 'not_active_skill'
  | 'skill_not_learned'
  | 'too_many_runes'
  | 'unknown_rune'
  | 'duplicate_rune'
  | 'rune_not_applicable'
  | 'runes_exclusive'
  | 'duplicate_skill'
  | 'too_many_skills';

/** Default rune slots of an active skill without `runeSlots` (GDD 4.1). */
const DEFAULT_RUNE_SLOTS = 2;

function zeroAttributes(): Record<AttributeId, number> {
  return { str: 0, agi: 0, vit: 0, int: 0, dex: 0, luk: 0 };
}

function isAttribute(a: string): a is AttributeId {
  return (ATTRIBUTES as readonly string[]).includes(a);
}

export function createCharacter(data: GameData): Character {
  return {
    level: 1,
    xp: 0,
    classId: data.progression.starterClassId,
    allocated: zeroAttributes(),
    skills: {},
    skillRunes: {},
    equipment: {},
    buffs: [],
    bonusEffects: [],
  };
}

/** Deep copy (what-if runs such as the quick gear compare). */
export function cloneCharacter(ch: Character): Character {
  return JSON.parse(JSON.stringify(ch)) as Character;
}

// ---------------------------------------------------------------- level / xp

/** floor(xpCurve.base × lv ^ xpCurve.exponent). */
export function xpToNext(data: GameData, lv: number): number {
  const { base, exponent } = data.progression.xpCurve;
  return Math.floor(base * Math.pow(lv, exponent));
}

export function levelCap(data: GameData): number {
  return data.progression.levelCap;
}

/** Adds xp and levels up as often as it covers; at the cap xp stays 0. Returns levels gained. */
export function addXp(ch: Character, data: GameData, amount: number): number {
  const cap = levelCap(data);
  if (ch.level >= cap || !Number.isFinite(amount) || amount <= 0) return 0;
  ch.xp += Math.floor(amount);
  let gained = 0;
  while (ch.level < cap && ch.xp >= xpToNext(data, ch.level)) {
    ch.xp -= xpToNext(data, ch.level);
    ch.level += 1;
    gained += 1;
  }
  if (ch.level >= cap) ch.xp = 0;
  return gained;
}

// ---------------------------------------------------------------- attributes

export function baseAttribute(ch: Character, data: GameData, attr: AttributeId): number {
  return data.progression.startingAttribute + (ch.allocated[attr] ?? 0);
}

export function attributePointsTotal(ch: Character, data: GameData): number {
  return (ch.level - 1) * data.progression.attributePointsPerLevel;
}

export function attributePointsSpent(ch: Character): number {
  return ATTRIBUTES.reduce((n, a) => n + (ch.allocated[a] ?? 0), 0);
}

export function unspentAttributePoints(ch: Character, data: GameData): number {
  return attributePointsTotal(ch, data) - attributePointsSpent(ch);
}

export function allocateAttribute(
  ch: Character,
  data: GameData,
  attr: string,
  points = 1,
): CharacterError | null {
  if (!isAttribute(attr)) return 'unknown_attribute';
  if (!Number.isInteger(points) || points <= 0) return 'invalid_amount';
  if (points > unspentAttributePoints(ch, data)) return 'not_enough_points';
  ch.allocated[attr] += points;
  return null;
}

/**
 * Spends every unspent point following the class's autoAllocate ratios: each point goes
 * to the attribute furthest below its target share (ratio × (spent + 1) − allocated);
 * ties go to the earlier attribute in str, agi, vit, int, dex, luk. Returns points spent.
 */
export function autoAllocateAttributes(ch: Character, data: GameData): number {
  const ratios = data.classes.get(ch.classId)?.autoAllocate ?? {};
  const weighted = ATTRIBUTES.filter((a) => (ratios[a] ?? 0) > 0);
  if (weighted.length === 0) return 0;
  let spent = 0;
  while (unspentAttributePoints(ch, data) > 0) {
    const total = attributePointsSpent(ch) + 1;
    let best: AttributeId = weighted[0] ?? 'str';
    let bestGap = -Infinity;
    for (const a of weighted) {
      const gap = (ratios[a] ?? 0) * total - ch.allocated[a];
      if (gap > bestGap + 1e-6) {
        bestGap = gap;
        best = a;
      }
    }
    ch.allocated[best] += 1;
    spent += 1;
  }
  return spent;
}

/** Returns every allocated point (respec; the gold cost is charged by the caller). */
export function resetAttributes(ch: Character): void {
  ch.allocated = zeroAttributes();
}

// ---------------------------------------------------------------- class

/** Current class followed by its ancestors (via parentId). */
export function classChain(ch: Character, data: GameData): string[] {
  const out: string[] = [];
  let cur: string | undefined = ch.classId;
  while (cur !== undefined && cur !== '' && !out.includes(cur)) {
    out.push(cur);
    cur = data.classes.get(cur)?.parentId;
  }
  return out;
}

/**
 * Whether a class is locked by content gating (M18): online.content.demo is on and the
 * class's releaseGate is one of demoLockedGates. Unknown classes are not gated.
 */
export function classGated(data: GameData, classId: string): boolean {
  const gate = data.classes.get(classId)?.releaseGate;
  const content = data.online.content;
  return content.demo && gate !== undefined && content.demoLockedGates.includes(gate);
}

export function canPromote(ch: Character, data: GameData, targetId: string): CharacterError | null {
  const target = data.classes.get(targetId);
  if (target === undefined) return 'unknown_class';
  if (!target.enabled) return 'class_disabled';
  if (classGated(data, targetId)) return 'class_gated';
  if (target.parentId !== ch.classId) return 'not_next_class';
  if (ch.level < target.unlockLevel) return 'level_too_low';
  return null;
}

/**
 * Promotes one step down the class tree (GDD 3.1: Lv 10 base, Lv 50 advanced). Level, xp,
 * attributes, skills and gear stay; the new class's promotionSkillPoints become unspent.
 */
export function promote(ch: Character, data: GameData, targetId: string): CharacterError | null {
  const err = canPromote(ch, data, targetId);
  if (err === null) ch.classId = targetId;
  return err;
}

/** Classes the member may promote to right now (canPromote passes), in data order. */
export function promotableClasses(ch: Character, data: GameData): string[] {
  return [...data.classes.keys()].filter((id) => canPromote(ch, data, id) === null);
}

/**
 * The next class on the way from `fromId` to the planned class `planId` (the class in
 * planId's chain whose parent is fromId), or null when planId is not below fromId.
 */
export function nextClassToward(data: GameData, fromId: string, planId: string): string | null {
  const seen = new Set<string>();
  let cur: string | undefined = planId;
  while (cur !== undefined && cur !== '' && !seen.has(cur)) {
    seen.add(cur);
    const parent: string | undefined = data.classes.get(cur)?.parentId;
    if (parent === fromId) return cur;
    cur = parent;
  }
  return null;
}

// ---------------------------------------------------------------- skills

/**
 * max(0, level − skillPointStartLevel + 1) × skillPointsPerLevel, plus the
 * promotionSkillPoints of every class in the chain (M20 advanced classes).
 */
export function skillPointsTotal(ch: Character, data: GameData): number {
  const { skillPointStartLevel, skillPointsPerLevel } = data.progression;
  const bonus = classChain(ch, data).reduce(
    (n, id) => n + (data.classes.get(id)?.promotionSkillPoints ?? 0),
    0,
  );
  return Math.max(0, ch.level - skillPointStartLevel + 1) * skillPointsPerLevel + bonus;
}

export function skillPointsSpent(ch: Character): number {
  return Object.values(ch.skills).reduce((n, lv) => n + lv, 0);
}

export function unspentSkillPoints(ch: Character, data: GameData): number {
  return skillPointsTotal(ch, data) - skillPointsSpent(ch);
}

export function skillLevel(ch: Character, skillId: string): number {
  return ch.skills[skillId] ?? 0;
}

export function canLearn(ch: Character, data: GameData, skillId: string): CharacterError | null {
  const sk = data.skills.get(skillId);
  if (sk === undefined) return 'unknown_skill';
  if (!classChain(ch, data).includes(sk.classId)) return 'wrong_class';
  if (skillLevel(ch, skillId) >= sk.maxLevel) return 'max_level';
  if (unspentSkillPoints(ch, data) <= 0) return 'not_enough_points';
  for (const r of sk.requires ?? []) {
    if (skillLevel(ch, r.skillId) < r.level) return 'requires_not_met';
  }
  return null;
}

/** Raises a skill by one level. */
export function learnSkill(ch: Character, data: GameData, skillId: string): CharacterError | null {
  const err = canLearn(ch, data, skillId);
  if (err === null) ch.skills[skillId] = skillLevel(ch, skillId) + 1;
  return err;
}

/** Returns every skill point and unslots all runes (cost is charged by the caller). */
export function resetSkills(ch: Character): void {
  ch.skills = {};
  ch.skillRunes = {};
  delete ch.autoCast;
}

/** Replaces the runes slotted into a learned active skill. */
export function setRunes(
  ch: Character,
  data: GameData,
  skillId: string,
  runeIds: readonly string[],
): CharacterError | null {
  const sk = data.skills.get(skillId);
  if (sk === undefined) return 'unknown_skill';
  if (sk.kind !== 'active') return 'not_active_skill';
  if (skillLevel(ch, skillId) <= 0) return 'skill_not_learned';
  if (runeIds.length > (sk.runeSlots ?? DEFAULT_RUNE_SLOTS)) return 'too_many_runes';
  for (const [i, rid] of runeIds.entries()) {
    const rune = data.runes.get(rid);
    if (rune === undefined) return 'unknown_rune';
    if (runeIds.indexOf(rid) !== i) return 'duplicate_rune';
    const applies = rune.appliesTo ?? [];
    if (applies.length > 0 && (sk.target === undefined || !applies.includes(sk.target))) {
      return 'rune_not_applicable';
    }
    const excl = rune.exclusiveWith ?? [];
    if (runeIds.some((other) => excl.includes(other))) return 'runes_exclusive';
  }
  ch.skillRunes[skillId] = [...runeIds];
  return null;
}

/** Learnable skills of the class chain (ancestors first), in data order. */
export function classSkills(ch: Character, data: GameData): Skill[] {
  const chain = classChain(ch, data).reverse();
  const out: Skill[] = [];
  for (const cid of chain) {
    for (const sk of data.skills.values()) if (sk.classId === cid) out.push(sk);
  }
  return out;
}

/**
 * Spends every skill point: each point raises the learnable skill with the lowest level
 * (ties: data order). Returns points spent.
 */
export function autoLearnSkills(ch: Character, data: GameData): number {
  const candidates = classSkills(ch, data);
  let spent = 0;
  while (unspentSkillPoints(ch, data) > 0) {
    let best: string | null = null;
    let bestLv = Infinity;
    for (const sk of candidates) {
      if (canLearn(ch, data, sk.id) === null && skillLevel(ch, sk.id) < bestLv) {
        bestLv = skillLevel(ch, sk.id);
        best = sk.id;
      }
    }
    if (best === null) break;
    learnSkill(ch, data, best);
    spent += 1;
  }
  return spent;
}

/**
 * Learned active skills of the class chain for the default bar: the current class first,
 * then its ancestors (M20: an advanced class's own actives lead), data order within a class.
 */
function learnedActive(ch: Character, data: GameData): string[] {
  const out: string[] = [];
  for (const cid of classChain(ch, data)) {
    for (const sk of data.skills.values()) {
      if (sk.classId === cid && sk.kind === 'active' && skillLevel(ch, sk.id) > 0) out.push(sk.id);
    }
  }
  return out;
}

/**
 * Auto-cast bar (GDD 4.2). With a player order (ch.autoCast, non-empty): its ids that are
 * still learned active skills of the class chain, in that order, at most `limit`. Without:
 * the first `limit` learned active skills, current class first (learnedActive).
 */
export function skillBar(ch: Character, data: GameData, limit: number): string[] {
  const n = Math.max(0, limit);
  const learned = learnedActive(ch, data);
  const order = ch.autoCast ?? [];
  if (order.length === 0) return learned.slice(0, n);
  const ok = new Set(learned);
  return order.filter((id, i) => ok.has(id) && order.indexOf(id) === i).slice(0, n);
}

/**
 * Sets the player's auto-cast order (GDD 4.2): learned active skills of the class chain,
 * no duplicates, at most `limit` (combat.autoCast.maxSkills). [] restores the default bar.
 */
export function setAutoCast(
  ch: Character,
  data: GameData,
  order: readonly string[],
  limit: number,
): CharacterError | null {
  if (order.length > Math.max(0, limit)) return 'too_many_skills';
  const own = new Set(classSkills(ch, data).map((sk) => sk.id));
  for (const [i, id] of order.entries()) {
    const sk = data.skills.get(id);
    if (sk === undefined) return 'unknown_skill';
    if (!own.has(id)) return 'wrong_class';
    if (sk.kind !== 'active') return 'not_active_skill';
    if (skillLevel(ch, id) <= 0) return 'skill_not_learned';
    if (order.indexOf(id) !== i) return 'duplicate_skill';
  }
  if (order.length === 0) delete ch.autoCast;
  else ch.autoCast = [...order];
  return null;
}
