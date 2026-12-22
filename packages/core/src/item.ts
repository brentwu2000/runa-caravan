// Item instances (GDD 9): creation from a base, affix rolls, identify, reroll, sockets and
// the account-binding rule. Plain JSON-serializable data; every function is pure (returns
// a new item, never mutates its input). Ported from archive/godot-m5 items.gd.
//
// Ids: core never invents item ids. Items come back without `uid`; the server's inventory
// service (CLAUDE.md rule 6) assigns the uuid when it inserts the row.
import type { GameData } from './data.js';
import type { Rng } from './rng.js';
import type { ATTRIBUTES, Effect, LootConfig, RARITIES, SLOTS } from './schemas.js';

export type SlotId = (typeof SLOTS)[number];
export type AttributeId = (typeof ATTRIBUTES)[number];
export type RarityId = (typeof RARITIES)[number];

/** A soul card socketed into an item; gold cards scale positive values by loot.cards.goldMultiplier. */
export interface CardEntry {
  id: string;
  gold?: boolean;
}

/** One rolled affix: affixes.json id, the rolled value and the tier index it came from. */
export interface AffixRoll {
  id: string;
  value: number;
  tier: number;
}

export interface ItemInstance {
  /** Server-assigned instance id (uuid); core leaves it unset. */
  uid?: string;
  /** items.json base id; base atk / matk / def / mdef are used when the instance has none. */
  baseId?: string;
  slot: SlotId;
  /** Rolled base values. Undefined -> the base item's value (or 0 without a base). */
  atk?: number;
  matk?: number;
  def?: number;
  mdef?: number;
  /** Refine level (GDD 9.5); weapons scale atk / matk, other slots scale def. */
  refine?: number;
  /** Base implicit + affix + legendary effects, already rolled to concrete values. */
  effects?: Effect[];
  cards?: CardEntry[];
  sockets?: number;
  rarity?: RarityId;
  ilvl?: number;
  affixes?: AffixRoll[];
  legendaryId?: string;
  /** Epic and better drop unidentified (affixes rolled but hidden). */
  identified?: boolean;
  /** Account-bound: cannot be traded (identified epic+, refined to +7, or a card socketed). */
  bound?: boolean;
  /** Affix index locked by the first reroll (GDD 9.6); -1 = none yet. */
  rerollLock?: number;
}

/** An item rolled by loot / createItem: every M4 field present. */
export interface GearItem extends ItemInstance {
  baseId: string;
  rarity: RarityId;
  ilvl: number;
  affixes: AffixRoll[];
  effects: Effect[];
  cards: CardEntry[];
  sockets: number;
  refine: number;
  identified: boolean;
  bound: boolean;
  rerollLock: number;
}

export type Outcome<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };

export function ok<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}

export function err<E extends string>(error: E): { ok: false; error: E } {
  return { ok: false, error };
}

/** Deep copy of plain JSON data (items, effects, collections). */
export function cloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function rarityIndex(cfg: LootConfig, rarity: string): number {
  return cfg.rarities.findIndex((r) => r.id === rarity);
}

export function rarityDef(cfg: LootConfig, rarity: RarityId): LootConfig['rarities'][number] {
  const def = cfg.rarities.find((r) => r.id === rarity);
  if (def === undefined) throw new RangeError(`unknown rarity '${rarity}'`);
  return def;
}

/** Binding rule for identification: identified and at least loot.bindOnIdentifyFrom. */
export function bindsOnIdentify(cfg: LootConfig, item: Pick<ItemInstance, 'rarity'>): boolean {
  return rarityIndex(cfg, item.rarity ?? 'common') >= rarityIndex(cfg, cfg.bindOnIdentifyFrom);
}

function baseOf(data: GameData, baseId: string): NonNullable<ReturnType<GameData['items']['get']>> {
  const base = data.items.get(baseId);
  if (base === undefined) throw new RangeError(`unknown item base '${baseId}'`);
  return base;
}

/**
 * A fresh item of `rarity` on `baseId` at `ilvl` (GDD 9.2 steps 3–4). `legendaryId` adds
 * the legendary's fixed effects. Rarities with `identify: true` start unidentified.
 */
export function createItem(
  data: GameData,
  rng: Rng,
  baseId: string,
  rarity: RarityId,
  ilvl: number,
  legendaryId?: string,
): GearItem {
  const cfg = data.loot;
  const base = baseOf(data, baseId);
  const rd = rarityDef(cfg, rarity);
  const [lo, hi] = rd.affixes;
  const n = rng.int(lo, hi);
  const affixes: AffixRoll[] = [];
  const used: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = rollAffix(data, rng, base.slot, ilvl, used);
    if (a === null) break;
    affixes.push(a);
    used.push(affixGroup(data, a.id));
  }
  const identified = !rd.identify;
  const item: GearItem = {
    baseId,
    slot: base.slot,
    rarity,
    ilvl,
    affixes,
    effects: [],
    cards: [],
    sockets: rd.sockets,
    refine: 0,
    identified,
    bound: false,
    rerollLock: -1,
  };
  if (legendaryId !== undefined) item.legendaryId = legendaryId;
  item.bound = identified && bindsOnIdentify(cfg, item);
  item.effects = itemEffects(data, item);
  return item;
}

function affixGroup(data: GameData, id: string): string {
  return data.affixes.get(id)?.group ?? id;
}

/** Affix ids usable on `slot` ('any' or listing the slot), minus `usedGroups`, in data order. */
export function affixPool(data: GameData, slot: SlotId, usedGroups: readonly string[]): string[] {
  const out: string[] = [];
  for (const [id, a] of data.affixes) {
    if (usedGroups.includes(a.group)) continue;
    if (a.slots === 'any' || a.slots.includes(slot)) out.push(id);
  }
  return out;
}

/** One rolled affix; tier = the highest with minIlvl <= ilvl. Null when the pool is empty. */
export function rollAffix(
  data: GameData,
  rng: Rng,
  slot: SlotId,
  ilvl: number,
  usedGroups: readonly string[],
): AffixRoll | null {
  const id = rng.pick(affixPool(data, slot, usedGroups));
  if (id === undefined) return null;
  const tiers = data.affixes.get(id)?.tiers ?? [];
  let ti = 0;
  tiers.forEach((t, i) => {
    if (t.minIlvl <= ilvl) ti = i;
  });
  const tier = tiers[ti];
  if (tier === undefined) return null;
  return { id, value: rollAffixValue(rng, tier.min, tier.max), tier: ti };
}

/** Uniform in [lo, hi]; whole numbers when hi >= 2, otherwise 3 decimals. */
export function rollAffixValue(rng: Rng, lo: number, hi: number): number {
  const v = rng.floatRange(lo, hi);
  if (hi >= 2) return Math.round(v);
  return Math.round(v * 1000) / 1000;
}

/** Base implicit + affixes (template effect with the rolled value) + legendary effects. */
export function itemEffects(data: GameData, item: ItemInstance): Effect[] {
  const out: Effect[] = [];
  const base = item.baseId === undefined ? undefined : data.items.get(item.baseId);
  for (const e of base?.implicit ?? []) out.push(cloneJson(e));
  for (const a of item.affixes ?? []) {
    const tmpl = data.affixes.get(a.id)?.effect;
    if (tmpl === undefined) continue;
    out.push({ ...cloneJson(tmpl), value: a.value } as Effect);
  }
  if (item.legendaryId !== undefined) {
    for (const e of data.legendaries.get(item.legendaryId)?.effects ?? []) {
      out.push(cloneJson(e));
    }
  }
  return out;
}

/** GDD 9.6: identifyGoldPerIlvl × ilvl gold (the caller charges it or a scroll). */
export function identifyCost(cfg: LootConfig, item: Pick<ItemInstance, 'ilvl'>): number {
  return Math.round(cfg.identifyGoldPerIlvl * (item.ilvl ?? 1));
}

/** Identified copy; binds it when the rarity is bindOnIdentifyFrom or better. */
export function identifyItem<T extends ItemInstance>(cfg: LootConfig, item: T): T {
  const out = cloneJson(item);
  out.identified = true;
  if (bindsOnIdentify(cfg, out)) out.bound = true;
  return out;
}

export type RerollError = 'BAD_INDEX' | 'UNIDENTIFIED' | 'LOCKED_TO_OTHER' | 'NO_AFFIX';

/**
 * GDD 9.6 reroll: re-rolls affix `index` (never into a group another affix uses). The first
 * reroll locks that index; later rerolls may only target it. The cost is charged by the caller.
 */
export function rerollAffix(
  data: GameData,
  rng: Rng,
  item: GearItem,
  index: number,
): Outcome<GearItem, RerollError> {
  if (!Number.isInteger(index) || index < 0 || index >= item.affixes.length) {
    return err('BAD_INDEX');
  }
  if (!item.identified) return err('UNIDENTIFIED');
  if (item.rerollLock >= 0 && item.rerollLock !== index) return err('LOCKED_TO_OTHER');
  const used = item.affixes.filter((_, i) => i !== index).map((a) => affixGroup(data, a.id));
  const a = rollAffix(data, rng, item.slot, item.ilvl, used);
  if (a === null) return err('NO_AFFIX');
  const out = cloneJson(item);
  out.affixes[index] = a;
  out.rerollLock = index;
  out.effects = itemEffects(data, out);
  return ok(out);
}

export type SocketError = 'RARITY_TOO_LOW' | 'MAX_SOCKETS';

/** GDD 9.6 diamond chisel: epic or better, up to maxSockets. The cost is charged by the caller. */
export function addSocket<T extends ItemInstance>(
  cfg: LootConfig,
  item: T,
): Outcome<T, SocketError> {
  if (rarityIndex(cfg, item.rarity ?? 'common') < rarityIndex(cfg, cfg.socketMinRarity)) {
    return err('RARITY_TOO_LOW');
  }
  if ((item.sockets ?? 0) >= cfg.maxSockets) return err('MAX_SOCKETS');
  const out = cloneJson(item);
  out.sockets = (item.sockets ?? 0) + 1;
  return ok(out);
}

/** Whether any class in `classChain` may use the item's base (no classIds = anyone). */
export function usableBy(
  data: GameData,
  item: Pick<ItemInstance, 'baseId'>,
  classChain: readonly string[],
): boolean {
  const ids = item.baseId === undefined ? undefined : data.items.get(item.baseId)?.classIds;
  if (ids === undefined || ids.length === 0) return true;
  return classChain.some((c) => ids.includes(c));
}
