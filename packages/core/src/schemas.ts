// Zod schemas for every packages/core/data/*.json kind (GDD 2–10).
// Ported from the archived GDScript validator (archive/godot-m5: scripts/data/schema.gd).
// Pure: no I/O. Every object is strict (unknown keys are errors); integer fields use .int().
import { z } from 'zod';

// ---------------------------------------------------------------- enums

export const ELEMENTS = [
  'none',
  'fire',
  'ice',
  'lightning',
  'water',
  'earth',
  'wind',
  'holy',
  'dark',
  'poison',
] as const;
export const RACES = [
  'beast',
  'plant',
  'insect',
  'undead',
  'demon',
  'humanoid',
  'construct',
  'spirit',
] as const;
export const SIZES = ['small', 'medium', 'large'] as const;
export const TIERS = ['normal', 'elite', 'boss', 'mvp'] as const;
/** Elemental statuses (GDD 5.4) plus control / debuff statuses used by skills. */
export const STATUSES = [
  'burn',
  'freeze',
  'shock',
  'wet',
  'poison',
  'curse',
  'bind',
  'stun',
  'mark',
] as const;
export const ATTRIBUTES = ['str', 'agi', 'vit', 'int', 'dex', 'luk'] as const;
export const BASE_STATS = [
  'maxHp',
  'maxMp',
  'atk',
  'matk',
  'def',
  'mdef',
  'aps',
  'hit',
  'flee',
  'critChance',
  'critDmg',
  'magicCrit',
  'mpRegen',
  'hpRegenPct',
  'damageBonus',
  'cooldownReduction',
  'lifesteal',
  'physicalLifesteal',
  'statusChance',
  'healTaken',
  'threat',
  'moveSpeed',
  // attribute-threshold passives (GDD 2.3)
  'basicDoubleChance',
  'apsOverflowFlee',
  'defIgnore',
  // legendary specials (GDD 9.4)
  'critVsLowHp',
  'echoChance',
  'reactionEcho',
  // M18 base classes: outgoing heals, poison per-stack damage, summon damage
  'healPower',
  'poisonDamage',
  'summonDamage',
] as const;
export const ECONOMY_STATS = [
  'goldFind',
  'magicFind',
  'cardFind',
  'xpGain',
  'variantFind',
] as const;
export const TRIGGER_ON = [
  'hit',
  'crit',
  'kill',
  'struck',
  'tick',
  'skillCast',
  'death',
  'hpBelow',
  'enemyDeath',
] as const;
export const SLOTS = [
  'weapon',
  'offhand',
  'head',
  'body',
  'gloves',
  'boots',
  'belt',
  'amulet',
  'ring',
] as const;
export const WEAPON_TYPES = ['sword', 'shield', 'staff', 'orb', 'bow', 'quiver'] as const;
export const CARD_SLOTS = [
  'weapon',
  'offhand',
  'armor',
  'head',
  'gloves',
  'boots',
  'accessory',
  'any',
] as const;
export const SKILL_TARGETS = ['single', 'aoe', 'chain', 'self', 'party', 'line'] as const;
export const DAMAGE_TYPES = ['physical', 'magic'] as const;
export const RARITIES = [
  'common',
  'magic',
  'rare',
  'epic',
  'legendary',
  'mythic',
  'ancient',
] as const;
export const REACTION_IDS = [
  'steam_burst',
  'shatter',
  'toxic_ignite',
  'conduct',
  'purify',
  'gale',
] as const;
export const CLASS_MODS = ['hpMod', 'mpMod', 'baseAps'] as const;
/** M23 monster dive target rules (monsters.json `dive.target`). */
export const DIVE_TARGETS = ['lowest_hp', 'ranged', 'caster', 'back_random'] as const;
/** Display cues a monster trigger may carry (`fx`, event script `ability`): M19 sand whale,
 * M21 abyssal angler, M22 nameless codex, M25 hrimthurs king. */
export const MONSTER_FX = [
  'burrow',
  'sand_wave',
  'quake',
  'lure',
  'abyss_tide',
  'lights_out',
  'page_turn',
  'burn_pages',
  'erase_name',
  'forbidden_chapter',
  'frost_stomp',
  'blizzard',
  'bone_rise',
  'glacial_wrath',
] as const;
export type MonsterFx = (typeof MONSTER_FX)[number];

type ElementId = (typeof ELEMENTS)[number];

/** Every key a `stat` effect may target: attributes, base stats, res_<el>, dmg_<el>. */
export const STAT_KEYS: readonly string[] = [
  ...ATTRIBUTES,
  ...BASE_STATS,
  ...ELEMENTS.filter((e): e is Exclude<ElementId, 'none'> => e !== 'none').flatMap((e) => [
    `res_${e}`,
    `dmg_${e}`,
  ]),
];
/** Derived stats a progression formula may define (stat keys minus attributes). */
export const DERIVED_STAT_KEYS: readonly string[] = STAT_KEYS.filter(
  (k) => !(ATTRIBUTES as readonly string[]).includes(k),
);

export const Element = z.enum(ELEMENTS);
export const Race = z.enum(RACES);
export const Size = z.enum(SIZES);
export const Tier = z.enum(TIERS);
export const Status = z.enum(STATUSES);
export const Attribute = z.enum(ATTRIBUTES);
export const Slot = z.enum(SLOTS);
export const WeaponType = z.enum(WEAPON_TYPES);
export const CardSlot = z.enum(CARD_SLOTS);
export const SkillTarget = z.enum(SKILL_TARGETS);
export const DamageType = z.enum(DAMAGE_TYPES);
export const Rarity = z.enum(RARITIES);
export const TriggerOn = z.enum(TRIGGER_ON);
export const StatKey = z.enum(STAT_KEYS as [string, ...string[]]);

// ---------------------------------------------------------------- primitives

const str = z.string().min(1);
const num = z.number();
const int = z.number().int();
const nonNeg = z.number().min(0);
const unit = z.number().min(0).max(1);
const numbers = z.record(z.string(), num);

/** [lo, hi] integers with lo <= hi. */
const intPair = z
  .tuple([int, int])
  .refine(([lo, hi]) => lo <= hi, { message: 'min > max (expected [min, max])' });

/** A string or a non-empty list of strings, each in `values` (damageVs / filter conditions). */
function oneOrMany<T extends readonly [string, ...string[]]>(values: T) {
  return z.union([z.enum(values), z.array(z.enum(values))]);
}

/** Scaling = { base, perLevel }; resolved as base + perLevel * (level - 1). */
export const Scaling = z.strictObject({ base: num, perLevel: num.optional() });
export type Scaling = z.infer<typeof Scaling>;
const numOrScaling = z.union([num, Scaling]);
/** Probability, plain or scaled per level; the base stays within [0, 1]. */
const unitOrScaling = z.union([unit, z.strictObject({ base: unit, perLevel: num.optional() })]);

function requireIf(
  ctx: z.core.$RefinementCtx,
  cond: boolean,
  present: boolean,
  key: string,
  why: string,
): void {
  if (cond && !present) {
    ctx.addIssue({ code: 'custom', path: [key], message: `required when ${why}` });
  }
}

// ---------------------------------------------------------------- effect DSL (GDD 8)

const StatEffect = z.strictObject({
  kind: z.literal('stat'),
  stat: StatKey,
  op: z.enum(['add', 'mul']),
  value: numOrScaling,
  when: z.strictObject({ hpBelow: unit }).optional(),
});

const DamageVsEffect = z.strictObject({
  kind: z.literal('damageVs'),
  filter: z
    .strictObject({
      race: oneOrMany(RACES).optional(),
      element: oneOrMany(ELEMENTS).optional(),
      size: oneOrMany(SIZES).optional(),
      tier: oneOrMany(TIERS).optional(),
      status: oneOrMany(STATUSES).optional(),
      damageType: oneOrMany(DAMAGE_TYPES).optional(),
    })
    .refine((f) => Object.keys(f).length > 0, { message: 'filter needs at least one condition' }),
  value: numOrScaling,
});

const TriggerEffect = z
  .strictObject({
    kind: z.literal('trigger'),
    on: TriggerOn,
    chance: unitOrScaling,
    cooldownSec: nonNeg.optional(),
    everyN: int.min(1).optional(),
    threshold: unit.optional(),
    /** Display only: the strip's cue when the trigger fires (event script `ability`). */
    fx: z.enum(MONSTER_FX).optional(),
    when: z
      .strictObject({
        attackElement: Element.optional(),
        targetStatus: Status.optional(),
        attackKind: z.enum(['basic', 'skill']).optional(),
      })
      .optional(),
    get action() {
      return Action;
    },
  })
  .superRefine((e, ctx) => {
    requireIf(ctx, e.on === 'hpBelow', e.threshold !== undefined, 'threshold', "on is 'hpBelow'");
  });

// skillId-or-tag and non-empty patch are checked in data.ts (checkReferences):
// a refine here breaks type inference of the recursive Skill <-> Effect schema.
const ModifySkillEffect = z.strictObject({
  kind: z.literal('modifySkill'),
  skillId: str.optional(),
  tag: str.optional(),
  get patch() {
    return SkillPatch;
  },
});

const EconomyEffect = z.strictObject({
  kind: z.literal('economy'),
  stat: z.enum(ECONOMY_STATS),
  value: numOrScaling,
});

export const Effect = z.discriminatedUnion('kind', [
  StatEffect,
  DamageVsEffect,
  TriggerEffect,
  ModifySkillEffect,
  EconomyEffect,
]);
export type Effect = z.infer<typeof Effect>;

const DamageAction = z
  .strictObject({
    do: z.literal('damage'),
    element: Element,
    multiplier: numOrScaling,
    target: z.enum(['self_target', 'aoe']),
    radius: nonNeg.optional(),
    damageType: DamageType.optional(),
  })
  .superRefine((a, ctx) => {
    requireIf(ctx, a.target === 'aoe', a.radius !== undefined, 'radius', "target is 'aoe'");
  });

const ApplyStatusAction = z
  .strictObject({
    do: z.literal('applyStatus'),
    status: Status,
    stacks: int.min(1).optional(),
    durationSec: nonNeg.optional(),
    value: numOrScaling.optional(),
    target: z.enum(['self_target', 'self', 'aoe', 'all']).optional(),
    radius: nonNeg.optional(),
  })
  .superRefine((a, ctx) => {
    requireIf(ctx, a.target === 'aoe', a.radius !== undefined, 'radius', "target is 'aoe'");
  });

const HealAction = z.strictObject({
  do: z.literal('heal'),
  percentMaxHp: numOrScaling,
  target: z.enum(['self', 'party']),
});

const SummonAction = z.strictObject({
  do: z.literal('summon'),
  summonId: str,
  durationSec: nonNeg,
  /** combat.summons only: multiplier on the summon's powerFromOwner (per skill level). */
  power: numOrScaling.optional(),
  count: int.min(1).optional(),
});

const BuffAction = z
  .strictObject({
    do: z.literal('buff'),
    get effect() {
      return Effect;
    },
    durationSec: nonNeg,
    target: z.enum(['self', 'party']),
    id: str.optional(),
    maxStacks: int.min(1).optional(),
  })
  .superRefine((a, ctx) => {
    requireIf(ctx, a.maxStacks !== undefined, a.id !== undefined, 'id', 'maxStacks is set');
  });

const ExtraLootRollAction = z.strictObject({ do: z.literal('extraLootRoll') });

const RemoveBuffAction = z.strictObject({ do: z.literal('removeBuff'), id: str });

const ShieldAction = z.strictObject({
  do: z.literal('shield'),
  scale: z.enum(['atk', 'matk', 'maxHp']),
  multiplier: numOrScaling,
  durationSec: nonNeg.optional(),
  target: z.enum(['self', 'party']).optional(),
});

export const Action = z.discriminatedUnion('do', [
  DamageAction,
  ApplyStatusAction,
  HealAction,
  SummonAction,
  BuffAction,
  ExtraLootRollAction,
  RemoveBuffAction,
  ShieldAction,
]);
export type Action = z.infer<typeof Action>;

const effects = z.array(Effect);

// ---------------------------------------------------------------- records

export const Region = z.strictObject({
  id: str,
  name: str,
  name_en: str,
  order: int.min(0),
  town: str,
  town_en: str.optional(),
  levelRange: intPair,
  theme: str,
  mvp: z.boolean(),
  cardPage: z.strictObject({ cards: z.array(z.string()), bonus: effects.optional() }).optional(),
  /** Content gate (M19): the region's maps are locked while online.content.demo lists it. */
  releaseGate: str.optional(),
});
export type Region = z.infer<typeof Region>;

export const ClassDef = z.strictObject({
  id: str,
  name: str,
  name_en: str,
  enabled: z.boolean(),
  tier: z.enum(['starter', 'base', 'advanced', 'awakened', 'hidden']),
  parentId: str.optional(),
  unlockLevel: int.min(1).max(100),
  hpMod: z.number().min(0.1),
  mpMod: z.number().min(0.1),
  baseAps: z.number().min(0.1).max(5),
  primaryStats: z.array(Attribute),
  damageType: DamageType,
  row: z.enum(['front', 'back']),
  autoAllocate: z
    .strictObject({
      str: nonNeg.optional(),
      agi: nonNeg.optional(),
      vit: nonNeg.optional(),
      int: nonNeg.optional(),
      dex: nonNeg.optional(),
      luk: nonNeg.optional(),
    })
    .superRefine((a, ctx) => {
      const values = Object.values(a).filter((v): v is number => v !== undefined);
      if (values.length === 0) return;
      const total = values.reduce((s, v) => s + v, 0);
      if (Math.abs(total - 1) > 0.001) {
        ctx.addIssue({ code: 'custom', message: `ratios must sum to 1.0, got ${total}` });
      }
    }),
  weaponTypes: z.array(WeaponType),
  offhandTypes: z.array(WeaponType).optional(),
  role: str.optional(),
  /** Display only: one line for the class-change menu. */
  description: str.optional(),
  /** Content gate: locked while online.content.demo lists it in demoLockedGates. */
  releaseGate: str.optional(),
  /** M20: extra skill points a member holds while this class is in its class chain. */
  promotionSkillPoints: int.min(0).optional(),
});
export type ClassDef = z.infer<typeof ClassDef>;

const skillShape = {
  id: str,
  name: str,
  name_en: str,
  classId: str,
  kind: z.enum(['active', 'passive']),
  maxLevel: int.min(1).max(20),
  requires: z.array(z.strictObject({ skillId: str, level: int.min(1) })).optional(),
  target: SkillTarget.optional(),
  element: Element.optional(),
  damageType: DamageType.optional(),
  multiplier: Scaling.optional(),
  hits: int.min(1).optional(),
  chainTargets: int.min(1).optional(),
  aoeRadius: nonNeg.optional(),
  cooldownSec: nonNeg.optional(),
  mpCost: Scaling.optional(),
  statusChance: unit.optional(),
  statusStacks: int.min(1).optional(),
  get effects() {
    return effects.optional();
  },
  runeSlots: int.min(0).max(4).optional(),
  tags: z.array(z.string()).optional(),
  healThreshold: unit.optional(),
  description: str.optional(),
  /** Display only: the strip's cue when the skill is cast (event script `cast`). */
  fx: z.enum(['heal', 'poison', 'curse', 'bind']).optional(),
};

/** `modifySkill.patch`: any subset of skill fields (GDD 8 `Partial<Skill>`). */
const SkillPatch = z.strictObject(skillShape).partial();

const ACTIVE_ONLY = ['target', 'multiplier', 'cooldownSec', 'mpCost', 'runeSlots'] as const;

export const Skill = z.strictObject(skillShape).superRefine((s, ctx) => {
  const active = s.kind === 'active';
  requireIf(ctx, active, s.target !== undefined, 'target', 'kind is active');
  requireIf(ctx, active, s.cooldownSec !== undefined, 'cooldownSec', 'kind is active');
  requireIf(ctx, active, s.mpCost !== undefined, 'mpCost', 'kind is active');
  requireIf(
    ctx,
    s.multiplier !== undefined,
    s.damageType !== undefined,
    'damageType',
    'multiplier is set',
  );
  requireIf(
    ctx,
    s.target === 'chain',
    s.chainTargets !== undefined,
    'chainTargets',
    "target is 'chain'",
  );
  requireIf(ctx, s.target === 'aoe', s.aoeRadius !== undefined, 'aoeRadius', "target is 'aoe'");
  if (!active) {
    for (const k of ACTIVE_ONLY) {
      if (s[k] !== undefined) {
        ctx.addIssue({ code: 'custom', path: [k], message: 'not allowed on a passive skill' });
      }
    }
  }
});
export type Skill = z.infer<typeof Skill>;

export const Rune = z.strictObject({
  id: str,
  name: str,
  name_en: str,
  text: str,
  appliesTo: z.array(SkillTarget).optional(),
  exclusiveWith: z.array(z.string()).optional(),
  mods: z
    .strictObject({
      projectiles: int.min(1).optional(),
      multiplierScale: nonNeg.optional(),
      delayedHit: z.strictObject({ delaySec: nonNeg, multiplier: nonNeg }).optional(),
      element: Element.optional(),
      triggerOn: z.strictObject({ on: TriggerOn, chance: unit }).optional(),
      aoeRadiusAdd: num.optional(),
      echoChance: unit.optional(),
      leechPct: unit.optional(),
    })
    .refine((m) => Object.keys(m).length > 0, { message: 'rune needs at least one mod' }),
});
export type Rune = z.infer<typeof Rune>;

export const Monster = z.strictObject({
  id: str,
  name: str,
  name_en: str,
  tier: Tier,
  level: int.min(1).max(200),
  race: Race,
  element: Element,
  size: Size,
  behavior: z.enum(['passive', 'aggressive', 'ranged', 'summoner']),
  abilities: effects.optional(),
  shape: z.enum(['blob', 'quad', 'biped', 'flyer', 'plant', 'object']),
  palette: z
    .array(z.string().regex(/^#[0-9a-fA-F]{6}$/, 'invalid color (use #rrggbb)'))
    .length(3, 'expected 3 colors'),
  artNote: str,
  dropTableId: str,
  cardId: str,
  variantOf: z.strictObject({ monsterIds: z.array(z.string()), chance: unit }).optional(),
  shell: z.boolean().optional(),
  dive: z
    .strictObject({
      /** Rolled when the monster stands at the front line and its cooldown is up. */
      chance: unit,
      /** Seconds between dive rolls (each roll restarts it, hit or miss). */
      cooldownSec: z.number().positive(),
      /** Which back-row member it charges (no match: any living back-row member). */
      target: z.enum(DIVE_TARGETS),
      /** Movement speed multiplier while charging and walking back. */
      speedMul: z.number().positive(),
      /** Damage multiplier of its basic attacks on the charged member once it arrives. */
      damageMul: z.number().positive().default(1),
      /** Rolls once within this distance of the front line (default: its attack range), so
       *  it can charge before a ranged party shoots it down on the approach. */
      triggerRange: nonNeg.optional(),
    })
    .optional(),
});
export type Monster = z.infer<typeof Monster>;
export type DiveTarget = (typeof DIVE_TARGETS)[number];

export const MapDef = z.strictObject({
  id: str,
  name: str,
  name_en: str,
  regionId: str,
  levelRange: intPair,
  density: z.number().min(1).max(10),
  eliteRate: unit,
  elementBias: z.array(Element),
  spawns: z
    .array(z.strictObject({ monsterId: str, weight: nonNeg }))
    .min(1, 'map needs at least one spawn'),
  bossId: str.optional(),
  mvpId: str.optional(),
  progressToBoss: int.min(1),
  unlockAfter: str.optional(),
  background: str,
});
export type MapDef = z.infer<typeof MapDef>;

export const Card = z
  .strictObject({
    id: str,
    monsterId: str,
    name: str,
    name_en: str,
    slot: CardSlot,
    effects,
  })
  .superRefine((c, ctx) => {
    if (c.id !== `${c.monsterId}_card`) {
      ctx.addIssue({ code: 'custom', path: ['id'], message: 'card id must be "<monsterId>_card"' });
    }
  });
export type Card = z.infer<typeof Card>;

export const DropTable = z.strictObject({
  id: str,
  equipChance: unit,
  equipCount: intPair,
  rareWeightMult: nonNeg,
  guaranteeMinRarity: z.enum(['common', 'magic', 'rare', 'epic', 'legendary']).optional(),
  runeChance: unit,
  materialChance: unit,
  cardChance: unit,
});
export type DropTable = z.infer<typeof DropTable>;

function weaponTypeRequired(
  r: { slot: string; weaponType?: string | undefined },
  ctx: z.core.$RefinementCtx,
): void {
  requireIf(ctx, r.slot === 'weapon', r.weaponType !== undefined, 'weaponType', "slot is 'weapon'");
}

export const ItemBase = z
  .strictObject({
    id: str,
    name: str,
    name_en: str,
    slot: Slot,
    weaponType: WeaponType.optional(),
    minIlvl: int.min(1),
    atk: nonNeg.optional(),
    matk: nonNeg.optional(),
    def: nonNeg.optional(),
    mdef: nonNeg.optional(),
    aps: nonNeg.optional(),
    classIds: z.array(z.string()).optional(),
    implicit: effects.optional(),
  })
  .superRefine(weaponTypeRequired);
export type ItemBase = z.infer<typeof ItemBase>;

export const Affix = z.strictObject({
  id: str,
  slots: z.union([z.literal('any'), z.array(Slot)]),
  group: str,
  tiers: z.array(
    z
      .strictObject({ minIlvl: int.min(1), min: num, max: num })
      .refine((t) => t.min <= t.max, { message: 'min > max' }),
  ),
  effect: Effect,
  text: str,
});
export type Affix = z.infer<typeof Affix>;

export const Legendary = z
  .strictObject({
    id: str,
    name: str,
    name_en: str,
    slot: Slot,
    weaponType: WeaponType.optional(),
    baseId: str,
    effects,
    sources: z
      .strictObject({
        maps: z.array(z.string()).optional(),
        regions: z.array(z.string()).optional(),
        monsters: z.array(z.string()).optional(),
        tiers: z.array(Tier).optional(),
      })
      .refine((s) => Object.keys(s).length > 0, {
        message: 'legendary needs at least one source',
      }),
    text: str,
  })
  .superRefine(weaponTypeRequired);
export type Legendary = z.infer<typeof Legendary>;

/** GDD 2.3: one passive per attribute threshold (50 / 100 / 150). */
export const AttributePassive = z
  .strictObject({
    id: str,
    name: str,
    name_en: str,
    attribute: Attribute,
    threshold: int.min(1),
    description: str.optional(),
    effects,
  })
  .superRefine((p, ctx) => {
    p.effects.forEach((e, i) => {
      if (e.kind === 'stat' && (ATTRIBUTES as readonly string[]).includes(e.stat)) {
        ctx.addIssue({
          code: 'custom',
          path: ['effects', i, 'stat'],
          message: 'threshold passives may not change attributes (thresholds read them)',
        });
      }
    });
  });
export type AttributePassive = z.infer<typeof AttributePassive>;

// ---------------------------------------------------------------- configs

/** A derived-stat formula: attribute / base / lv coefficients, optional classMod and cap. */
const DerivedFormula = z.strictObject({
  str: num.optional(),
  agi: num.optional(),
  vit: num.optional(),
  int: num.optional(),
  dex: num.optional(),
  luk: num.optional(),
  base: num.optional(),
  lv: num.optional(),
  classMod: z.enum(CLASS_MODS).optional(),
  cap: nonNeg.optional(),
});

export const Progression = z.strictObject({
  levelCap: int.min(1),
  startingAttribute: int.min(0),
  attributePointsPerLevel: int.min(0),
  xpCurve: z.strictObject({ base: nonNeg, exponent: nonNeg }),
  skillPointStartLevel: int.min(1),
  skillPointsPerLevel: int.min(0),
  starterClassId: str,
  refine: z.strictObject({ weaponPerLevel: nonNeg, armorPerLevel: nonNeg }),
  /** GDD 2.4 respec: freePerDay free resets per account per day, then goldPerLevel × level. */
  respec: z.strictObject({ freePerDay: int.min(0), goldPerLevel: nonNeg }),
  derived: z.partialRecord(z.enum(DERIVED_STAT_KEYS as [string, ...string[]]), DerivedFormula),
});
export type Progression = z.infer<typeof Progression>;

const ElementRow = z.partialRecord(Element, nonNeg);

const ReactionDef = z
  .object({ status: Status, element: Element, forceCrit: z.boolean().optional() })
  .catchall(num);

const TierMult = z.strictObject({ hp: nonNeg, atk: nonNeg, xp: nonNeg, gold: nonNeg });

/** data/combat.json: battle constants (GDD 5, 6.2). */
export const CombatConfig = z.strictObject({
  tickRate: int.min(1).max(60),
  field: z.strictObject({
    length: num,
    partyX: z.array(num),
    spawnX: num,
    spawnSpacing: num,
    monsterSpeed: num,
    meleeRange: num,
    rangedRange: num,
    monsterRangedRange: num,
    chainRadius: num,
    conductRadius: num,
  }),
  wave: z.strictObject({
    minSize: num,
    maxSize: num,
    sizeJitter: num,
    nextWaveDelaySec: num,
    restHpPctPerSec: num,
    restMpPctPerSec: num,
  }),
  threat: z.strictObject({ frontShare: num }),
  /** M23: a charging monster (monsters.json `dive`) crossing a living front-row member is
   *  stopped with p = clamp(base + perThreat × threat, 0, max). */
  intercept: z.strictObject({ base: unit, perThreat: num, max: unit }),
  /** M23: every intervalSec a charger stands on the back row, each living front-row member
   *  pulls it back with chance × (1 + threat). */
  peel: z.strictObject({ intervalSec: z.number().positive(), chance: unit }),
  damage: z.strictObject({
    varianceMin: num,
    varianceMax: num,
    mitigationK: num,
    hitBase: num,
    hitPerPoint: num,
    hitMin: num,
    hitMax: num,
    sameElement: num,
    undeadHoly: num,
    monsterBasicStatusChance: num,
  }),
  elementChart: z.partialRecord(Element, ElementRow),
  statuses: z.strictObject({
    durationSec: nonNeg,
    fromElement: z.partialRecord(Element, Status),
    burn: numbers.optional(),
    freeze: numbers.optional(),
    shock: numbers.optional(),
    wet: numbers.optional(),
    poison: numbers.optional(),
    curse: numbers.optional(),
    bind: numbers.optional(),
    stun: numbers.optional(),
    mark: numbers.optional(),
  }),
  reactions: z.strictObject({
    steam_burst: ReactionDef,
    shatter: ReactionDef,
    toxic_ignite: ReactionDef,
    conduct: ReactionDef,
    purify: ReactionDef,
    gale: ReactionDef,
  }),
  death: z.strictObject({
    reviveSec: num,
    bossTimeoutSec: num,
    burstWindowSec: num,
    resistGapShare: num,
    resistWindowSec: num,
  }),
  mvp: z.strictObject({ respawnMinMinutes: num, respawnMaxMinutes: num }),
  summonRewards: z.boolean(),
  /** Party summons scaled from their owner (summon actions may name these or a monster). */
  summons: z
    .record(
      str,
      z.strictObject({
        name: str,
        name_en: str,
        /** Owner atk (or matk for magic) share, times 1 + owner summonDamage. */
        powerFromOwner: nonNeg,
        hpFromOwner: nonNeg,
        aps: z.number().min(0.1).max(5),
        damageType: DamageType,
        element: Element,
        ranged: z.boolean(),
      }),
    )
    .default({}),
  monster: z.strictObject({
    hp: numbers,
    atk: numbers,
    defPerLevel: nonNeg,
    mdefPerLevel: nonNeg,
    flee: numbers,
    hit: numbers,
    aps: nonNeg,
    xp: numbers,
    gold: numbers,
    tierMult: z.strictObject({
      normal: TierMult,
      elite: TierMult,
      boss: TierMult,
      mvp: TierMult,
    }),
  }),
  autoCast: z.strictObject({ maxSkills: num, healThreshold: num, cooldownReductionCap: num }),
});
export type CombatConfig = z.infer<typeof CombatConfig>;

/** Pickup filter rule (GDD 9.7): first matching rule wins. */
export const FilterRule = z.strictObject({
  when: z.strictObject({
    rarity: oneOrMany(RARITIES).optional(),
    minRarity: Rarity.optional(),
    maxRarity: Rarity.optional(),
    slot: oneOrMany(SLOTS).optional(),
    classId: str.optional(),
    minSockets: int.min(0).optional(),
    maxSockets: int.min(0).optional(),
    affix: str.optional(),
  }),
  action: z.enum(['keep', 'salvage', 'sell']),
});
export type FilterRule = z.infer<typeof FilterRule>;

const perRarity = z.array(num).length(RARITIES.length, 'needs one number per rarity');

/** data/loot.json: rarity table, pity, identify, sockets, refine, filter (GDD 9, 10). */
export const LootConfig = z.strictObject({
  rarities: z
    .array(
      z.strictObject({
        id: Rarity,
        weight: nonNeg,
        affixes: intPair,
        sockets: int.min(0).max(3),
        identify: z.boolean(),
        enabled: z.boolean(),
      }),
    )
    .refine((rs) => rs.map((r) => r.id).join() === RARITIES.join(), {
      message: `must list ${RARITIES.join(', ')} in order`,
    }),
  boostFromRarity: Rarity,
  legendaryPity: int.min(1),
  baseIlvlWindow: int.min(0),
  identifyGoldPerIlvl: nonNeg,
  maxSockets: int.min(0).max(3),
  socketMinRarity: Rarity,
  /** Identifying an item of this rarity or better makes it account-bound (ROADMAP M4). */
  bindOnIdentifyFrom: Rarity,
  materialId: str,
  refine: z
    .strictObject({
      maxLevel: int.min(1).max(15),
      successPct: z.array(z.number().min(0).max(100)),
      keepOnFailFrom: int.min(1),
      downgradeFrom: int.min(1),
      smithBonusPerLevel: nonNeg,
      smithBonusMax: nonNeg,
      goldBase: nonNeg,
      /** M19: gold multiplier by item ilvl (highest band with minIlvl <= ilvl; none = 1). */
      goldByIlvl: z.array(z.strictObject({ minIlvl: int.min(1), mult: nonNeg })).default([]),
      accountBoundFrom: int.min(1),
    })
    .refine((r) => r.successPct.length >= r.maxLevel, {
      path: ['successPct'],
      message: 'needs at least maxLevel entries',
    }),
  rerollCost: z.record(z.string(), int.min(0)),
  socketCost: z.record(z.string(), int.min(0)),
  /** Material id -> count spent by identifying with a scroll instead of gold (GDD 9.6). */
  identifyScrollCost: z.record(z.string(), int.min(0)),
  /** Material id -> count spent when a guard stone saves a refine failure (GDD 9.5). */
  guardCost: z.record(z.string(), int.min(0)),
  /** Material id -> count spent by soul-card extraction (抽魂鉗; GDD 10: destroys the item). */
  extractCost: z.record(z.string(), int.min(0)),
  inventorySize: int.min(1),
  defaultFilter: z.array(FilterRule),
  maxDropsQueued: int.min(1),
  salvageOre: perRarity,
  sellGoldPerIlvl: perRarity,
  cards: z.strictObject({
    fuseCount: int.min(2),
    goldMultiplier: z.number().min(1),
    slotMap: z.record(CardSlot, z.array(Slot)),
  }),
});
export type LootConfig = z.infer<typeof LootConfig>;

/**
 * data/online.json: server-side idle settlement (GDD 11.2-11.3), MVP challenge (GDD 6.5)
 * and guild boss (GDD 15.3) numbers.
 */
export const OnlineConfig = z.strictObject({
  /** Content gating (M18): the demo build sets demo true; classes whose releaseGate is in
   *  demoLockedGates then refuse class changes (CLASS_GATED). Local dev keeps demo false. */
  content: z
    .strictObject({ demo: z.boolean(), demoLockedGates: z.array(str) })
    .default({ demo: false, demoLockedGates: [] }),
  settle: z.strictObject({
    /** Offline dt cap; the excess is discarded. */
    maxOfflineHours: z.number().positive(),
    /** The server rejects settle calls closer together than this. */
    minIntervalSec: nonNeg,
    /** Up to this many kills every kill rolls the full loot flow; above it, bulk rolls. */
    perKillRollMaxKills: int.min(1),
    /** Event script covers at most the last scriptWindowSec seconds. */
    scriptWindowSec: z.number().positive(),
    scriptMaxKills: int.min(1),
    /** How long before its kill a scripted monster spawns (shortened when kills are dense). */
    scriptSpawnLeadMs: int.min(0),
    /** Script skill cues (`cast` / `summon`): at most one per skill per this many seconds. */
    scriptCueMinGapSec: z.number().positive().default(6),
    /** M23 display-only attack cues (`hit`): at most maxPerKill per kill (incoming hits
     *  included) and max per script; a kill gets a monster-to-party hit with incomingChance.
     *  Drawn from a separate rng, so the settlement's rolls stay the same. */
    scriptHits: z
      .strictObject({
        maxPerKill: int.min(1),
        max: int.min(0),
        incomingChance: unit,
        frontCadenceMs: int.min(1),
        backCadenceMs: int.min(1),
      })
      .default({
        maxPerKill: 3,
        max: 240,
        incomingChance: 0.5,
        frontCadenceMs: 450,
        backCadenceMs: 600,
      }),
  }),
  mvp: z.strictObject({
    challengeSec: z.number().positive(),
    /** Interval of the boss hp samples in the MVP event script. */
    scriptHpSampleSec: z.number().positive(),
    /** M23: at most this many `hit` cues per second of fight in MVP / guild boss scripts. */
    scriptHitsPerSec: int.min(0).default(2),
    /** Challenge window after a spawn (GDD 6.5: 10 minutes). Spawn interval: combat.mvp. */
    windowSec: z.number().positive(),
    /** How often the scheduler checks spawns and window ends (ARCHITECTURE 7). */
    checkIntervalSec: z.number().positive(),
    /** Extra full MVP loot rolls for the window's first killer / top damage (GDD 6.5). */
    firstKillBonusRolls: int.min(0),
    topDamageBonusRolls: int.min(0),
    /** A challenge (manual or auto-go) needs the MVP's map unlocked. */
    requireMapUnlocked: z.boolean(),
  }),
  guildBoss: z.strictObject({
    /** Monster whose stats the guild boss fights with (its hp is replaced by the pool). */
    monsterId: str,
    /** Arena map of the attempt (no waves spawn). */
    mapId: str,
    attemptSec: z.number().positive(),
    /** Pool hp = hpPerMemberLevel × members × guild level (× enhancedHpMult when enhanced);
     *  members = guild members, at least 1 (the pool grows when members join mid-week). */
    hpPerMemberLevel: int.min(1),
    enhancedHpMult: z.number().min(1),
    attemptsPerDay: int.min(1),
    maxGuildLevel: int.min(1),
    /** How often the weekly settlement job looks for finished weeks (ARCHITECTURE 7). */
    settleCheckIntervalSec: z.number().positive(),
    /**
     * Weekly settlement pool by guild progress: entry min(defeats, length - 1). Each amount is
     * split among the week's attackers by damage share (largest remainder, core guild.ts).
     * `materials` are credited to players.materials (guild coins: guild.coinMaterialId);
     * every rune box opens at settlement into one uniformly rolled rune.
     */
    weeklyRewards: z
      .array(
        z.strictObject({
          materials: z.record(str, int.min(0)),
          runeBoxes: int.min(0),
        }),
      )
      .min(1),
  }),
  /** Guilds (GDD 15.3). */
  guild: z.strictObject({
    /** Party max level needed to found a guild, and its gold cost. */
    createMinLevel: int.min(1),
    createCostGold: int.min(0),
    nameMinLength: int.min(1),
    nameMaxLength: int.min(1),
    /** Member cap = min(memberCapMax, memberCapBase + memberCapPerLevel × guild level). */
    memberCapBase: int.min(1),
    memberCapPerLevel: int.min(0),
    memberCapMax: int.min(1),
    maxOfficers: int.min(0),
    /** Open applications one player may have at a time. */
    maxPendingApplications: int.min(1),
    /** players.materials key of the guild coin currency (weekly rewards, donations). */
    coinMaterialId: str,
    /**
     * Donations: currency -> units per guild fund point. The amount must be a positive
     * multiple; the funds pay for level-ups and techs and count as member contribution.
     */
    donation: z.strictObject({ guildCoin: int.min(1), gold: int.min(1) }),
    /** Funds to go from level i + 1 to i + 2; max guild level = length + 1. */
    levelUpCost: z.array(int.min(1)),
    /** Guild techs: every member's party gets the effects of the tech's current level. */
    techs: z
      .array(
        z.strictObject({
          id: str,
          name: str,
          name_en: str.optional(),
          /** Guild level that unlocks the tech. */
          unlockLevel: int.min(1),
          /** levels[i]: cost of reaching level i + 1 and the full effect list at it. */
          levels: z.array(z.strictObject({ cost: int.min(1), effects: z.array(Effect) })).min(1),
        }),
      )
      .refine((ts) => new Set(ts.map((t) => t.id)).size === ts.length, {
        message: 'duplicate tech id',
      }),
    listPageSize: int.min(1).max(100),
  }),
  /** Leaderboards (GDD 15.2): top N shown; weekly boards reset Monday 00:00 local time. */
  leaderboards: z.strictObject({
    topN: int.min(1).max(1000),
    /** Weekly board keys expire after this many weeks. */
    weeklyRetainWeeks: int.min(1),
    /** Fixed UTC offset of the weekly reset (Asia/Taipei = 8, no DST). */
    timeZoneOffsetHours: z.number().min(-12).max(14),
  }),
  /** Chat (GDD 15.5). */
  chat: z.strictObject({
    maxLength: int.min(1),
    /** One message per account per this many seconds. */
    minIntervalSec: z.number().positive(),
    /** Party max level needed to talk in the world channel. */
    worldMinLevel: int.min(1),
    /** Recent messages kept per channel for new logins. */
    historySize: int.min(1),
    /** Full log kept this long for moderation. */
    retainDays: int.min(1),
    reportsPerDay: int.min(1),
    /**
     * Party max level needed to report a message (only these reports count toward the
     * auto-mute, so fresh alt accounts cannot mute anyone). Default: worldMinLevel.
     */
    reportMinLevel: int.min(1).optional(),
    autoMute: z.strictObject({
      distinctReporters: int.min(1),
      windowHours: z.number().positive(),
      minutes: int.min(1),
    }),
    /** Named admin mute durations in minutes (plus "permanent"). */
    adminMuteMinutes: z.record(str, int.min(1)),
    /** Sensitive words: case-insensitive substring matches are replaced with '*'. */
    blocklist: z.array(z.string().min(1)),
    /** System-channel announcement of a successful refine to at least this level (GDD 15.5). */
    refineAnnounceLevel: int.min(1).optional(),
  }),
  /**
   * Player display names (GDD 15.1): length in code points; a change after the first one
   * (the auto-generated name is replaced for free) waits changeCooldownDays.
   */
  displayName: z
    .strictObject({
      minLength: int.min(1),
      maxLength: int.min(1),
      changeCooldownDays: nonNeg,
    })
    .default({ minLength: 2, maxLength: 12, changeCooldownDays: 30 }),
  /** Marketplace (GDD 15.4): gold only; listings escrow the goods until sold / cancelled. */
  market: z.strictObject({
    /** Fee burned on every sale (gold sink), percent of the price, rounded up. */
    feePct: z.number().min(0).max(50),
    /** Listing needs party max level >= listMinLevel and accounts.play_seconds >= hours. */
    listMinLevel: int.min(1),
    listMinPlayHours: nonNeg,
    /** Escrowed listings per seller (active + expired ones still waiting for bag room). */
    maxOpenListings: int.min(1),
    listingHours: z.number().positive(),
    /** Purchases per buyer per Asia/Taipei day. */
    dailyPurchaseCap: int.min(1),
    /** Price ceiling per unit: clamp(medianMult × trusted median unit price of the last
     *  historyDays of sales of the same goods, noHistoryMult × floor, maxFloorMult × floor);
     *  noHistoryMult × floor without a trusted median. The median counts each UNORDERED
     *  account pair once (median of the pairs' medians) and only when the sales have
     *  >= ceilingMinDistinctTraders distinct buyers and distinct sellers and
     *  >= ceilingMinDistinctPairs distinct pairs. maxFloorMult is an absolute cap: it bounds
     *  the gold one listing can move between colluding accounts, whatever the history. */
    priceHistoryDays: int.min(1),
    ceilingMedianMult: z.number().min(1),
    ceilingNoHistoryMult: z.number().min(1),
    ceilingMinDistinctTraders: int.min(1),
    ceilingMinDistinctPairs: int.min(1),
    ceilingMaxFloorMult: z.number().min(1),
    /** Review list (GDD 15.6): a pair of accounts with >= reviewPairTrades sales between them
     *  (either direction) within reviewPairDays is recorded in market_flags (no penalty). */
    reviewPairTrades: int.min(2),
    reviewPairDays: z.number().positive(),
    /** Equipment rarities that may be listed (never bound, equipped or with cards). */
    equipmentRarities: z.array(Rarity).min(1),
    /** Tradable stackable materials / consumables: id -> price floor per unit (gold). */
    materials: z.record(str, int.min(1)),
    /** Price floor per rune (every rune is tradable). */
    runeFloor: int.min(1),
    maxQuantity: int.min(1),
    pageSize: int.min(1).max(100),
    /** How often the expiry job runs (ARCHITECTURE 7), listings per run, and how long an
     *  expired item held for a full bag waits before the job tries it again. */
    expiryCheckIntervalSec: z.number().positive(),
    expiryBatchSize: int.min(1),
    expiryRetrySec: z.number().positive(),
  }),
  /** NPC shop (旅團雜貨商, M13): materials sold for gold (a gold sink), each with a per-account
   *  limit per Asia/Taipei day. Ids are players.materials keys (validated in data.ts). */
  shop: z.strictObject({
    items: z.array(z.strictObject({ id: str, price: int.min(1), dailyLimit: int.min(1) })),
  }),
  /** New account setup (server): party size, starting map, starter gear equipped on everyone. */
  account: z.strictObject({
    partySize: int.min(1).max(4),
    startMapId: str,
    starterItems: z.array(z.strictObject({ baseId: str, rarity: Rarity, ilvl: int.min(1) })),
    /** Granted once on class change (the only way into a class), keyed by the new class id:
     *  equipped when the slot is free after unusable gear is unequipped, otherwise to the bag. */
    classStarterItems: z
      .record(str, z.array(z.strictObject({ baseId: str, rarity: Rarity, ilvl: int.min(1) })))
      .default({}),
  }),
});
export type OnlineConfig = z.infer<typeof OnlineConfig>;

// ---------------------------------------------------------------- file registry

/** Record-array files: file name -> kind, schema, and whether the file must exist. */
export const RECORD_FILES = {
  'regions.json': { kind: 'regions', schema: Region, required: true },
  'classes.json': { kind: 'classes', schema: ClassDef, required: true },
  'skills.json': { kind: 'skills', schema: Skill, required: true },
  'runes.json': { kind: 'runes', schema: Rune, required: true },
  'monsters.json': { kind: 'monsters', schema: Monster, required: true },
  'maps.json': { kind: 'maps', schema: MapDef, required: true },
  'cards.json': { kind: 'cards', schema: Card, required: true },
  'drop_tables.json': { kind: 'dropTables', schema: DropTable, required: true },
  'attribute_passives.json': {
    kind: 'attributePassives',
    schema: AttributePassive,
    required: true,
  },
  'items.json': { kind: 'items', schema: ItemBase, required: false },
  'affixes.json': { kind: 'affixes', schema: Affix, required: false },
  'legendaries.json': { kind: 'legendaries', schema: Legendary, required: false },
} as const;

/** Single-object config files (always required). */
export const CONFIG_FILES = {
  'progression.json': { kind: 'progression', schema: Progression },
  'combat.json': { kind: 'combat', schema: CombatConfig },
  'loot.json': { kind: 'loot', schema: LootConfig },
  'online.json': { kind: 'online', schema: OnlineConfig },
} as const;
