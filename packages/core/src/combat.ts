// Battle simulation (GDD 5). step() advances one tick (combat.tickRate per second). All
// randomness goes through `rng`: same seed + same inputs give the same result. Pure: no
// clock, no I/O. Ported from archive/godot-m5 combat.gd.
//
// Scope notes: kills count `lootRolls` / `extraLootRolls` and call the optional `hooks`;
// loot attaches through lootHooks.ts (M4). MVPs are a server-wide event (GDD 6.5): they
// never spawn on a timer here; the caller uses spawnBoss(monsterId).
//
// Events ({ type, t, ... }) queue in an internal list (drainEvents()); types: hit, miss,
// crit, kill, struck, tick, skill_cast, reaction, status, heal, death, revive, wave, boss,
// wipe, stuck, level_up, loot_roll. Triggers run synchronously in the same tick.
import {
  autoAllocateAttributes,
  autoLearnSkills,
  canPromote,
  nextClassToward,
  promote,
  skillBar,
  skillLevel,
  addXp,
  type Character,
} from './character.js';
import { Combatant, mergeRuneMods, defaultRuneMods, type RuneMods } from './combatant.js';
import { damageVsBonus, elementMod, hitChance, mitigation } from './damage.js';
import type { GameData } from './data.js';
import { valueAt, type TriggerEffect } from './effectSet.js';
import { computeMonsterStats } from './monsterStats.js';
import { Rng } from './rng.js';
import {
  REACTION_IDS,
  type Action,
  type CombatConfig,
  type DiveTarget,
  type MapDef,
  type Monster,
  type Skill,
} from './schemas.js';
import { computeStats } from './stats.js';

/** Undrained events beyond this are dropped oldest-first. */
export const MAX_EVENTS = 4096;
/** Triggers may fire from inside at most this many nested trigger actions. */
export const MAX_TRIGGER_DEPTH = 2;

export type CombatEventType =
  | 'hit'
  | 'miss'
  | 'crit'
  | 'kill'
  | 'struck'
  | 'tick'
  | 'skill_cast'
  | 'reaction'
  | 'status'
  | 'heal'
  | 'death'
  | 'revive'
  | 'wave'
  | 'boss'
  | 'wipe'
  | 'stuck'
  | 'level_up'
  | 'loot_roll'
  | 'summon'
  /** A trigger with a display `fx` fired (src, id, fx, durationSec). */
  | 'ability'
  /** M23: monster src starts charging back-row member dst. */
  | 'dive'
  /** M23: the charge of src ended (dst = its target; reason arrive | intercept | target_down). */
  | 'dive_end'
  /** M23: front-row member src stopped the charging monster dst. */
  | 'intercept'
  /** M23: front-row member src pulled monster dst off the back row. */
  | 'peel';
export type EventValue = string | number | boolean;
export interface CombatEvent {
  readonly type: CombatEventType;
  /** Seconds since the start of the combat. */
  readonly t: number;
  readonly [key: string]: EventValue;
}

export type StuckReason = 'low_damage' | 'burst_death' | 'resist_gap';
export type ReactionId = (typeof REACTION_IDS)[number];

export interface CombatTotals {
  /** Kills that give rewards (summons excluded unless combat.summonRewards). */
  kills: number;
  killsByTier: Record<string, number>;
  /** monster id -> rewarded kills. */
  killsByMonster: Record<string, number>;
  /** monster id -> effective tier -> rewarded kills (an elite stand-in counts as 'elite'). */
  killsByMonsterTier: Record<string, Record<string, number>>;
  /** XP granted, summed over party members (each gets the full amount × own xpGain). */
  xp: number;
  gold: number;
  deaths: number;
  wipes: number;
  stuck: Record<string, number>;
  reactions: Record<string, number>;
  /** One per rewarded kill (M4 attaches drops via hooks.onKill). */
  lootRolls: number;
  extraLootRolls: number;
  bossKills: number;
  mvpKills: number;
  bossKillSeconds: number[];
  damageDealt: number;
  damageTaken: number;
  levelUps: number;
  summonKills: number;
  /** M23: dives started, and how many front-row members stopped / pulled back. */
  dives: number;
  intercepts: number;
  peels: number;
  /** monster id -> dives started. */
  divesByMonster: Record<string, number>;
}

export interface CombatHooks {
  /** A rewarded monster kill (one loot roll). */
  onKill?: (monster: Combatant, combat: Combat) => void;
  /** An extraLootRoll action on a non-summon monster target. */
  onExtraLootRoll?: (monster: Combatant, combat: Combat) => void;
}

export interface CombatOptions {
  /** Class to promote each member to on level-up (auto build), by member index. */
  plans?: readonly string[];
  /** Queue events (default true). Off for headless measurement runs. */
  recordEvents?: boolean;
  /** GDD 5.5: after a wipe go back to the map's unlockAfter (default true). */
  retreatOnWipe?: boolean;
  /** Spawn regular waves and bosses (default true). Off for scripted fights. */
  waves?: boolean;
  /** Kills grant XP to the characters (default true). Totals count XP either way. */
  grantXp?: boolean;
  /** Level-ups auto-promote / allocate / learn (default true). */
  autoBuild?: boolean;
  hooks?: CombatHooks;
}

/** Options of one hit (GDD 5.2). */
export interface DealOpts {
  mult?: number;
  dtype?: string;
  element?: string;
  /** Basic attack (enables basicDoubleChance and monster basic status chance). */
  basic?: boolean;
  skill?: string;
  level?: number;
  statusChance?: number;
  statusStacks?: number;
  leech?: number;
  /** 0 = a real hit; > 0 = derived damage (no reactions, on-hit triggers or statuses). */
  depth?: number;
}

interface TriggerCtx {
  target: Combatant | null;
  element?: string;
  amount?: number;
  skill?: string;
  level?: number;
}

type Scheduled =
  | { at: number; kind: 'hit'; src: number; dst: number; opts: DealOpts }
  | {
      at: number;
      kind: 'zone';
      src: number;
      x: number;
      radius: number;
      amount: number;
      knockback: number;
      left: number;
    };

/** Depth of non-hit damage (DoT, gale pulses): no struck triggers, no reactions. */
const DOT_DEPTH = 3;
const EPS = 1e-4;

export function emptyTotals(): CombatTotals {
  return {
    kills: 0,
    killsByTier: {},
    killsByMonster: {},
    killsByMonsterTier: {},
    xp: 0,
    gold: 0,
    deaths: 0,
    wipes: 0,
    stuck: {},
    reactions: {},
    lootRolls: 0,
    extraLootRolls: 0,
    bossKills: 0,
    mvpKills: 0,
    bossKillSeconds: [],
    damageDealt: 0,
    damageTaken: 0,
    levelUps: 0,
    summonKills: 0,
    dives: 0,
    intercepts: 0,
    peels: 0,
    divesByMonster: {},
  };
}

function inc(rec: Record<string, number>, key: string, n = 1): void {
  rec[key] = (rec[key] ?? 0) + n;
}

export class Combat {
  readonly data: GameData;
  readonly cfg: CombatConfig;
  readonly rng: Rng;
  mapId = '';
  map: MapDef;

  tick = 0;
  time = 0;
  party: Combatant[] = [];
  monsters: Combatant[] = [];
  /** Party-side summons: they attack, monsters never target them, they never count as deaths. */
  allies: Combatant[] = [];

  recordEvents: boolean;
  retreatOnWipe: boolean;
  waves: boolean;
  grantXp: boolean;
  autoBuild: boolean;
  hooks: CombatHooks;

  waveIndex = 0;
  progress = 0;
  waveDelay = 0;
  bossUid = -1;
  bossStarted = 0;
  bossTimeoutSec: number;
  lastStuckReason: StuckReason | '' = '';
  /** x of the party's front line (largest party x). */
  frontX = 0;
  totals: CombatTotals = emptyTotals();

  private events: CombatEvent[] = [];
  private nextUidValue = 0;
  private readonly tickRate: number;
  private readonly dt: number;
  private scheduled: Scheduled[] = [];
  /** [time, element, amount] of damage the party took. */
  private takenLog: [number, string, number][] = [];
  private readonly variants = new Map<string, string[]>();
  private actionDepth = 0;
  private readonly triggerKeys = new WeakMap<object, string>();

  /**
   * `members` are used in place: level-ups (grantXp / autoBuild) change them. Clone them
   * first (cloneCharacter) for what-if runs.
   */
  constructor(
    data: GameData,
    seed: number,
    mapId: string,
    members: readonly Character[],
    opts: CombatOptions = {},
  ) {
    this.data = data;
    this.cfg = data.combat;
    this.rng = new Rng(seed);
    this.tickRate = this.cfg.tickRate;
    this.dt = 1 / this.tickRate;
    this.recordEvents = opts.recordEvents ?? true;
    this.retreatOnWipe = opts.retreatOnWipe ?? true;
    this.waves = opts.waves ?? true;
    this.grantXp = opts.grantXp ?? true;
    this.autoBuild = opts.autoBuild ?? true;
    this.hooks = opts.hooks ?? {};
    this.bossTimeoutSec = this.cfg.death.bossTimeoutSec;
    for (const [id, mo] of data.monsters) {
      for (const baseId of mo.variantOf?.monsterIds ?? []) {
        const list = this.variants.get(baseId) ?? [];
        list.push(id);
        this.variants.set(baseId, list);
      }
    }
    members.forEach((ch, i) => {
      const c = new Combatant();
      c.uid = this.nextUid();
      c.side = 'party';
      c.character = ch;
      c.planClass = opts.plans?.[i] ?? '';
      this.party.push(c);
      this.refreshMember(c, true);
    });
    this.placeParty();
    this.map = this.mapDef(mapId);
    this.setMap(mapId);
  }

  private nextUid(): number {
    this.nextUidValue += 1;
    return this.nextUidValue;
  }

  private mapDef(id: string): MapDef {
    const m = this.data.maps.get(id);
    if (m === undefined) throw new RangeError(`unknown map '${id}'`);
    return m;
  }

  setMap(id: string): void {
    this.map = this.mapDef(id);
    this.mapId = id;
    this.monsters = [];
    this.allies = [];
    this.scheduled = [];
    this.progress = 0;
    this.waveDelay = 0;
    this.bossUid = -1;
  }

  /** Re-reads a party member's Character (after level-up, gear or buff change). */
  refreshMember(c: Combatant, full = false): void {
    const ch = c.character;
    if (ch === null) return;
    const oldFrac = full ? 1 : c.hpFrac();
    const r = computeStats({ ...ch, buffs: c.buffs }, this.data, { hpFrac: oldFrac });
    c.stats = r.stats;
    c.economy = r.economy;
    c.effects = r.effects;
    c.level = ch.level;
    const cls = this.data.classes.get(ch.classId);
    c.recordId = ch.classId;
    c.row = cls?.row ?? 'front';
    c.damageType = cls?.damageType ?? 'physical';
    c.ranged = c.row === 'back';
    c.hasConditional = c.effects.stats.some((e) => e.effect.when !== undefined);
    c.skillBar = skillBar(ch, this.data, Math.floor(this.cfg.autoCast.maxSkills));
    c.runeMods = new Map();
    for (const [sid, runes] of Object.entries(c.effects.skillRunes)) {
      c.runeMods.set(sid, mergeRuneMods(runes, this.data.skills.get(sid)?.target));
    }
    if (full) {
      c.hp = c.maxHp();
      c.mp = c.maxMp();
      c.lastFullHpTime = this.time;
    } else {
      c.hp = Math.min(c.hp, c.maxHp());
      c.mp = Math.min(c.mp, c.maxMp());
    }
  }

  /** Front-row members first (party order), then the back row, on field.partyX slots. */
  placeParty(): void {
    const xs = this.cfg.field.partyX;
    const order = [
      ...this.party.filter((c) => c.row === 'front'),
      ...this.party.filter((c) => c.row !== 'front'),
    ];
    this.frontX = -Infinity;
    order.forEach((c, i) => {
      c.x = xs[Math.min(i, xs.length - 1)] ?? 0;
      this.frontX = Math.max(this.frontX, c.x);
    });
    if (order.length === 0) this.frontX = xs[0] ?? 0;
  }

  /** Returns and clears the queued events (at most MAX_EVENTS, newest kept). */
  drainEvents(): CombatEvent[] {
    const out = this.events.length > MAX_EVENTS ? this.events.slice(-MAX_EVENTS) : this.events;
    this.events = [];
    return out;
  }

  private emit(type: CombatEventType, data: Record<string, EventValue> = {}): void {
    if (!this.recordEvents) return;
    this.events.push({ ...data, type, t: this.time });
    // trim in batches so a full queue does not cost O(n) per event
    if (this.events.length > MAX_EVENTS + 1024) this.events = this.events.slice(-MAX_EVENTS);
  }

  // ============================================================== main loop

  step(): void {
    this.tick += 1;
    this.time = this.tick * this.dt;
    this.updateTimers();
    if (this.tick % this.tickRate === 0) this.perSecond();
    this.runScheduled();
    this.spawnLogic();
    this.moveMonsters();
    for (const c of this.party.slice()) this.act(c);
    for (const a of this.allies.slice()) this.act(a);
    for (const m of this.monsters.slice()) this.act(m);
    this.cleanup();
    this.checkBossTimeout();
    this.checkWipe();
  }

  runSeconds(seconds: number): void {
    const n = Math.round(seconds * this.tickRate);
    for (let i = 0; i < n; i++) this.step();
  }

  allUnits(): Combatant[] {
    return [...this.party, ...this.allies, ...this.monsters];
  }

  private updateTimers(): void {
    const dt = this.dt;
    for (const c of this.allUnits()) {
      if (!c.alive) continue;
      c.nextAction = Math.max(0, c.nextAction - dt);
      c.disabledFor = Math.max(0, c.disabledFor - dt);
      if (c.shieldFor > 0) {
        c.shieldFor -= dt;
        if (c.shieldFor <= 0) {
          c.shield = 0;
          c.shieldFor = -1;
        }
      }
      for (const [k, v] of c.cooldowns) c.cooldowns.set(k, Math.max(0, v - dt));
      for (const [k, v] of c.triggerCd) c.triggerCd.set(k, Math.max(0, v - dt));
      for (const [sid, st] of c.statuses) {
        st.remaining -= dt;
        if (st.remaining <= 0) c.statuses.delete(sid);
      }
      if (c.buffs.length > 0) {
        let changed = false;
        for (let i = c.buffs.length - 1; i >= 0; i--) {
          const b = c.buffs[i];
          if (b === undefined) continue;
          b.remainingSec -= dt;
          if (b.remainingSec <= 0) {
            c.buffs.splice(i, 1);
            changed = true;
          }
        }
        if (changed) this.refreshStats(c);
      }
    }
    for (const c of this.party) {
      if (!c.alive && c.reviveAt >= 0 && this.time >= c.reviveAt - 1e-9) this.revive(c);
    }
    for (const u of [...this.monsters, ...this.allies]) {
      if (u.alive && u.expireAt >= 0 && this.time >= u.expireAt - 1e-9) u.alive = false;
    }
  }

  private statusNum(sid: string, key: string): number {
    const st = (this.cfg.statuses as Record<string, unknown>)[sid];
    if (typeof st !== 'object' || st === null) return 0;
    const v = (st as Record<string, unknown>)[key];
    return typeof v === 'number' ? v : 0;
  }

  private perSecond(): void {
    this.emit('tick', { second: Math.floor(this.tick / this.tickRate) });
    for (const c of this.allUnits()) {
      if (!c.alive) continue;
      const burn = c.statuses.get('burn');
      if (burn !== undefined) this.dot(c, burn.power * this.statusNum('burn', 'dpsPct'), 'fire');
      const poison = c.statuses.get('poison');
      if (c.alive && poison !== undefined) {
        const pct = this.statusNum('poison', 'dpsPctPerStack');
        this.dot(c, poison.power * pct * poison.stacks, 'poison');
      }
      if (!c.alive) continue;
      if (c.side === 'party') {
        c.mp = Math.min(c.maxMp(), c.mp + c.stat('mpRegen'));
        if (this.monsters.length === 0) {
          const w = this.cfg.wave;
          this.heal(c, c.maxHp() * w.restHpPctPerSec, false);
          c.mp = Math.min(c.maxMp(), c.mp + c.maxMp() * w.restMpPctPerSec);
        }
        if (c.stat('hpRegenPct') > 0) this.heal(c, c.maxHp() * c.stat('hpRegenPct'), false);
        if (c.hasConditional) {
          const now = this.conditionalState(c);
          if (now !== c.lowHpState) {
            c.lowHpState = now;
            this.refreshStats(c);
          }
        }
      }
      this.fire(c, 'tick', { target: this.nearestEnemy(c, Infinity) });
    }
    const window = this.cfg.death.resistWindowSec;
    while (this.takenLog.length > 0 && this.time - (this.takenLog[0]?.[0] ?? 0) > window) {
      this.takenLog.shift();
    }
  }

  /** Whether any hpBelow-conditional stat effect currently applies. */
  private conditionalState(c: Combatant): boolean {
    return c.effects.stats.some((e) => {
      const w = e.effect.when;
      return w !== undefined && c.hpFrac() < w.hpBelow;
    });
  }

  private refreshStats(c: Combatant): void {
    if (c.side === 'party' && c.character !== null) {
      this.refreshMember(c);
      return;
    }
    if (c.record === null) return;
    const r = computeMonsterStats(c.record, this.cfg, c.tier, c.buffs);
    c.stats = r.stats;
    c.effects = r.effects;
    c.hp = Math.min(c.hp, c.maxHp());
  }

  private cleanup(): void {
    this.monsters = this.monsters.filter((m) => m.alive);
    this.allies = this.allies.filter((a) => a.alive);
  }

  // ============================================================== waves

  private spawnLogic(): void {
    if (!this.waves || this.monsters.length > 0) return;
    if (this.waveDelay > 0) {
      this.waveDelay -= this.dt;
      return;
    }
    const wc = this.cfg.wave;
    this.waveDelay = wc.nextWaveDelaySec;
    this.waveIndex += 1;
    const spawnX = this.cfg.field.spawnX;
    const need = this.map.progressToBoss;
    if (need > 0 && this.progress >= need) {
      this.progress = 0;
      if (this.map.bossId !== undefined) {
        this.spawnBoss(this.map.bossId);
        return;
      }
    }
    const jitter = Math.round(wc.sizeJitter);
    const size = Math.min(
      Math.round(wc.maxSize),
      Math.max(
        Math.round(wc.minSize),
        Math.round(this.map.density) + this.rng.int(-jitter, jitter),
      ),
    );
    const normals: MapDef['spawns'] = [];
    const elites: MapDef['spawns'] = [];
    for (const s of this.map.spawns) {
      (this.data.monsters.get(s.monsterId)?.tier === 'elite' ? elites : normals).push(s);
    }
    const weight = (s: MapDef['spawns'][number]): number => s.weight;
    const spacing = this.cfg.field.spawnSpacing;
    let start = 0;
    if (this.rng.chance(this.map.eliteRate)) {
      const elite = this.rng.weighted(elites, weight);
      if (elite !== undefined) this.spawn(elite.monsterId, spawnX);
      else {
        const n = this.rng.weighted(normals, weight);
        if (n !== undefined) this.spawn(n.monsterId, spawnX, 'elite');
      }
      start = 1;
    }
    const variantFind = this.partyEconomy('variantFind');
    for (let i = start; i < size; i++) {
      const pick = this.rng.weighted(normals, weight);
      if (pick === undefined) break;
      let id = pick.monsterId;
      for (const vid of this.variants.get(id) ?? []) {
        const chance = this.data.monsters.get(vid)?.variantOf?.chance ?? 0;
        if (this.rng.chance(chance * (1 + variantFind))) {
          id = vid;
          break;
        }
      }
      this.spawn(id, spawnX + spacing * i);
    }
    this.emit('wave', { index: this.waveIndex, size: this.monsters.length });
  }

  /**
   * Spawns a boss / MVP at the spawn point and starts its timer: not killed within
   * `timeoutSec` (default death.bossTimeoutSec) records stuck `low_damage`.
   */
  spawnBoss(monsterId: string, timeoutSec?: number): Combatant {
    const b = this.spawn(monsterId, this.cfg.field.spawnX);
    this.bossUid = b.uid;
    this.bossStarted = this.time;
    this.bossTimeoutSec = timeoutSec ?? this.cfg.death.bossTimeoutSec;
    this.emit('boss', { uid: b.uid, id: b.recordId, tier: b.tier });
    return b;
  }

  /** Adds a monster at x (tierOverride promotes e.g. a normal monster to elite). */
  spawn(id: string, x: number, tierOverride?: Monster['tier']): Combatant {
    const rec = this.data.monsters.get(id);
    if (rec === undefined) throw new RangeError(`unknown monster '${id}'`);
    const m = new Combatant();
    m.uid = this.nextUid();
    m.side = 'monster';
    m.recordId = id;
    m.record = rec;
    const r = computeMonsterStats(rec, this.cfg, tierOverride);
    m.stats = r.stats;
    m.effects = r.effects;
    m.economy = r.economy;
    m.tier = r.tier;
    m.level = rec.level;
    m.race = rec.race;
    m.element = rec.element;
    m.size = rec.size;
    m.ranged = rec.behavior === 'ranged';
    m.damageType = 'physical';
    m.x = x;
    m.hp = m.maxHp();
    m.lastFullHpTime = this.time;
    m.nextAction = 1 / Math.max(0.1, m.stat('aps'));
    this.monsters.push(m);
    return m;
  }

  /**
   * A combat.summons unit for a party owner (M18 gear_turret): power and hp are shares of the
   * owner's, power × scale × (1 + owner summonDamage); hit / crit copy the owner. Monsters
   * never target it; it never counts as a death; monsters it kills reward the party as usual.
   */
  partySummon(owner: Combatant, id: string, durationSec: number, scale = 1): Combatant | null {
    const def = this.cfg.summons[id];
    if (def === undefined) return null;
    const s = new Combatant();
    s.uid = this.nextUid();
    s.side = 'party';
    s.recordId = id;
    s.isSummon = true;
    s.ownerUid = owner.uid;
    s.expireAt = this.time + durationSec;
    s.damageType = def.damageType;
    s.element = def.element;
    s.ranged = def.ranged;
    s.row = 'back';
    s.level = owner.level;
    const power =
      this.power(owner, def.damageType) *
      def.powerFromOwner *
      scale *
      Math.max(0, 1 + owner.stat('summonDamage'));
    s.stats = {
      maxHp: Math.max(1, owner.maxHp() * def.hpFromOwner),
      [def.damageType === 'magic' ? 'matk' : 'atk']: power,
      aps: def.aps,
      hit: owner.stat('hit'),
      critChance: owner.stat('critChance'),
      critDmg: owner.stat('critDmg'),
    };
    s.hp = s.maxHp();
    s.x = def.ranged ? owner.x : this.frontX;
    s.nextAction = 0;
    this.allies.push(s);
    this.emit('summon', { src: owner.uid, uid: s.uid, id, durationSec });
    return s;
  }

  /** Sum of an economy stat over the party (goldFind, magicFind, ...). */
  partyEconomy(key: string): number {
    let total = 0;
    for (const c of this.party) total += c.economy[key] ?? 0;
    return total;
  }

  // ============================================================== movement / targeting

  private moveMonsters(): void {
    const speed = this.cfg.field.monsterSpeed;
    const slow = this.statusNum('freeze', 'slowPct');
    for (const m of this.monsters) {
      const dive = m.record?.dive;
      if (dive !== undefined && m.alive) m.diveCd = Math.max(0, m.diveCd - this.dt);
      if (!m.alive || m.disabledFor > 0) continue;
      if (m.diveUid >= 0) this.checkDiveTarget(m);
      const target = this.monsterTarget(m);
      if (target === null) continue;
      const v = speed * (m.hasStatus('freeze') ? 1 - slow : 1);
      if (m.diveUid >= 0) {
        this.moveDiver(m, target, v * (dive?.speedMul ?? 1));
        continue;
      }
      // M23: a charger that was pulled back / lost its target walks back to the front line
      if (m.x < this.frontX - EPS) {
        m.x = Math.min(this.frontX, m.x + v * (dive?.speedMul ?? 1) * this.dt);
        continue;
      }
      const stop = this.frontX + this.range(m);
      if (m.x > stop) m.x = Math.max(stop, m.x - v * this.dt);
      const trigger = this.frontX + Math.max(this.range(m), dive?.triggerRange ?? 0);
      if (dive !== undefined && m.x <= trigger + EPS) this.tryDive(m, dive);
    }
  }

  /**
   * M23: a monster with `dive` standing at the front line rolls `chance` once per
   * `cooldownSec`; on a hit it charges a back-row member picked by `dive.target`. No
   * back-row member alive: no roll.
   */
  private tryDive(m: Combatant, dive: NonNullable<Monster['dive']>): void {
    if (m.diveCd > 0) return;
    m.diveCd = dive.cooldownSec;
    const back = this.party.filter((c) => c.alive && c.row !== 'front');
    if (back.length === 0 || !this.rng.chance(dive.chance)) return;
    const target = this.diveTarget(dive.target, back);
    if (target === null) return;
    m.diveUid = target.uid;
    m.targetUid = target.uid;
    m.diveArrived = false;
    m.peelTimer = 0;
    this.totals.dives += 1;
    inc(this.totals.divesByMonster, m.recordId);
    this.emit('dive', { src: m.uid, dst: target.uid });
  }

  /** lowest_hp: lowest hp fraction; ranged / caster: physical / magic back row (else any). */
  private diveTarget(rule: DiveTarget, back: Combatant[]): Combatant | null {
    if (rule === 'lowest_hp') {
      let best: Combatant | null = null;
      for (const c of back) if (best === null || c.hpFrac() < best.hpFrac() - EPS) best = c;
      return best;
    }
    let pool = back;
    if (rule === 'ranged' || rule === 'caster') {
      const want = rule === 'caster' ? 'magic' : 'physical';
      const match = back.filter((c) => c.damageType === want);
      if (match.length > 0) pool = match;
    }
    if (rule === 'back_random') return this.rng.pick(pool) ?? null;
    return pool[0] ?? null;
  }

  /** Ends a charge whose target died (it re-targets by threat and walks back). */
  private checkDiveTarget(m: Combatant): void {
    const t = this.unit(m.diveUid);
    if (t !== null && t.alive) return;
    if (!m.diveArrived)
      this.emit('dive_end', { src: m.uid, dst: m.diveUid, reason: 'target_down' });
    m.diveUid = -1;
    m.diveArrived = false;
    m.targetUid = -1;
  }

  /**
   * M23: moves a charger toward its target's spot. Every living front-row member it passes
   * may stop it (combat.intercept); once there it attacks, and every peel.intervalSec each
   * living front-row member may pull it back (combat.peel).
   */
  private moveDiver(m: Combatant, target: Combatant, v: number): void {
    const front = this.party.filter((c) => c.alive && c.row === 'front' && c !== target);
    if (m.diveArrived) {
      m.peelTimer += this.dt;
      const pc = this.cfg.peel;
      if (m.peelTimer + EPS < pc.intervalSec) return;
      m.peelTimer = 0;
      for (const f of front) {
        if (!this.rng.chance(Math.min(1, pc.chance * Math.max(0, 1 + f.stat('threat'))))) continue;
        this.totals.peels += 1;
        this.emit('peel', { src: f.uid, dst: m.uid });
        m.diveUid = -1;
        m.diveArrived = false;
        m.targetUid = f.uid;
        return;
      }
      return;
    }
    const stop = target.x + this.range(m);
    const prev = m.x;
    m.x = prev > stop ? Math.max(stop, prev - v * this.dt) : Math.min(stop, prev + v * this.dt);
    const ic = this.cfg.intercept;
    for (const f of front) {
      if (!(prev >= f.x - EPS && m.x < f.x - EPS)) continue;
      const p = Math.min(ic.max, Math.max(0, ic.base + ic.perThreat * f.stat('threat')));
      if (!this.rng.chance(p)) continue;
      this.totals.intercepts += 1;
      this.emit('intercept', { src: f.uid, dst: m.uid });
      this.emit('dive_end', { src: m.uid, dst: f.uid, reason: 'intercept' });
      // stopped where it was: it steps back to the front line before attacking
      m.diveUid = -1;
      m.targetUid = f.uid;
      return;
    }
    if (Math.abs(m.x - stop) <= EPS) {
      m.diveArrived = true;
      this.emit('dive_end', { src: m.uid, dst: target.uid, reason: 'arrive' });
    }
  }

  range(c: Combatant): number {
    const f = this.cfg.field;
    if (c.side === 'monster') return c.ranged ? f.monsterRangedRange : f.meleeRange;
    return c.ranged ? f.rangedRange : f.meleeRange;
  }

  /** GDD 5.1: the front row shares frontShare of monster threat, the back row the rest. */
  monsterTarget(m: Combatant): Combatant | null {
    const cur = this.unit(m.targetUid);
    if (cur !== null && cur.alive) return cur;
    const front = this.party.filter((c) => c.alive && c.row === 'front');
    const back = this.party.filter((c) => c.alive && c.row !== 'front');
    if (front.length === 0 && back.length === 0) {
      m.targetUid = -1;
      return null;
    }
    const share = this.cfg.threat.frontShare;
    const pool = [...front, ...back];
    const weights = [
      ...front.map(
        (c) => ((back.length > 0 ? share : 1) / front.length) * Math.max(0, 1 + c.stat('threat')),
      ),
      ...back.map(
        (c) =>
          ((front.length > 0 ? 1 - share : 1) / back.length) * Math.max(0, 1 + c.stat('threat')),
      ),
    ];
    const pick = pool[Math.max(0, this.rng.weightedIndex(weights))] ?? null;
    m.targetUid = pick?.uid ?? -1;
    return pick;
  }

  unit(uid: number): Combatant | null {
    if (uid < 0) return null;
    for (const list of [this.party, this.monsters, this.allies]) {
      for (const c of list) if (c.uid === uid) return c;
    }
    return null;
  }

  private enemies(c: Combatant): Combatant[] {
    return c.side === 'party' ? this.monsters : this.party;
  }

  private alliesOf(c: Combatant): Combatant[] {
    return c.side === 'party' ? this.party : this.monsters;
  }

  /**
   * Where c measures its reach from. Monsters stay at the party's front line (M23 chargers
   * excepted: they stand at their target), so party melee reaches from the front line and
   * monsters measure to it; ranged party members shoot from their own spot.
   */
  private origin(c: Combatant): number {
    return c.side === 'party' && c.ranged ? c.x : this.frontX;
  }

  /** Closest living enemy within `reach` of c (ties: list order). */
  nearestEnemy(c: Combatant, reach: number): Combatant | null {
    let best: Combatant | null = null;
    let bestD = Infinity;
    const o = this.origin(c);
    for (const e of this.enemies(c)) {
      if (!e.alive) continue;
      const d = c.side === 'party' ? Math.abs(e.x - o) : Math.abs(c.x - this.frontX);
      if (d <= reach && d < bestD) {
        best = e;
        bestD = d;
      }
    }
    return best;
  }

  private enemiesNear(c: Combatant, x: number, radius: number): Combatant[] {
    return this.enemies(c).filter((e) => e.alive && Math.abs(e.x - x) <= radius);
  }

  // ============================================================== actions

  private act(c: Combatant): void {
    if (!c.alive || c.disabledFor > 0 || c.nextAction > 0) return;
    let target: Combatant | null;
    if (c.side === 'monster') {
      target = this.monsterTarget(c);
      if (target === null) return;
      if (c.diveUid >= 0) {
        // M23: a charger attacks only once it stands at its target
        if (!c.diveArrived) return;
      } else if (c.x - this.frontX > this.range(c) + EPS || c.x < this.frontX - EPS) return;
    } else {
      target = this.nearestEnemy(c, this.range(c));
      if (target === null) return;
      for (const sid of c.skillBar) {
        if (this.canCast(c, sid, target)) {
          this.cast(c, sid, target, 1, false, false);
          c.nextAction = 1 / Math.max(0.1, c.stat('aps'));
          return;
        }
      }
    }
    // M23: an arrived charger hits its back-row target with dive.damageMul
    const diveMul =
      c.diveArrived && c.diveUid === target.uid ? (c.record?.dive?.damageMul ?? 1) : 1;
    this.deal(c, target, { mult: diveMul, basic: true });
    c.nextAction = 1 / Math.max(0.1, c.stat('aps'));
  }

  runesOf(c: Combatant, sid: string): RuneMods {
    return c.runeMods.get(sid) ?? defaultRuneMods();
  }

  private mpCost(sk: Skill, lv: number): number {
    return sk.mpCost === undefined ? 0 : valueAt(sk.mpCost, lv);
  }

  /** GDD 4.2: learned, off cooldown, enough MP, not trigger-runed; heals wait for a hurt ally. */
  canCast(c: Combatant, sid: string, target: Combatant | null): boolean {
    const sk = this.data.skills.get(sid);
    if (sk === undefined || c.character === null) return false;
    const lv = skillLevel(c.character, sid);
    if (lv <= 0 || (c.cooldowns.get(sid) ?? 0) > 0) return false;
    if (this.runesOf(c, sid).triggerOn !== undefined) return false;
    if (c.mp < this.mpCost(sk, lv)) return false;
    if (isHealSkill(sk)) {
      const th = sk.healThreshold ?? this.cfg.autoCast.healThreshold;
      return this.party.some((a) => a.alive && a.hpFrac() < th);
    }
    return target !== null;
  }

  /** Casts a skill: MP / cooldown (unless free), skillCast triggers, hits, runes, echo. */
  cast(
    c: Combatant,
    sid: string,
    target: Combatant | null,
    scale: number,
    echo: boolean,
    free: boolean,
  ): void {
    const sk = this.data.skills.get(sid);
    if (sk === undefined || c.character === null) return;
    const lv = skillLevel(c.character, sid);
    const mods = this.runesOf(c, sid);
    if (!free) {
      c.mp -= this.mpCost(sk, lv);
      const cdr = Math.min(
        this.cfg.autoCast.cooldownReductionCap,
        Math.max(0, c.stat('cooldownReduction')),
      );
      c.cooldowns.set(sid, (sk.cooldownSec ?? 0) * (1 - cdr));
    }
    this.emit('skill_cast', { src: c.uid, skill: sid, dst: target?.uid ?? -1 });
    this.fire(c, 'skillCast', { target, skill: sid, level: lv });
    if (sk.multiplier !== undefined && target !== null) {
      const mult = valueAt(sk.multiplier, lv) * scale * mods.multiplierScale;
      const element = mods.element ?? sk.element ?? 'none';
      const targets = this.skillTargets(c, sk, target, mods);
      const hits = sk.hits ?? 1;
      const opts: DealOpts = {
        mult,
        dtype: sk.damageType ?? c.damageType,
        element,
        skill: sid,
        level: lv,
        statusChance: sk.statusChance ?? 0,
        statusStacks: sk.statusStacks ?? 1,
        leech: mods.leechPct,
      };
      for (const t of targets) {
        for (let h = 0; h < hits; h++) {
          if (!t.alive) break;
          this.deal(c, t, { ...opts });
          if (mods.delayedHit !== undefined) {
            this.scheduled.push({
              at: this.time + mods.delayedHit.delaySec,
              kind: 'hit',
              src: c.uid,
              dst: t.uid,
              opts: { ...opts, mult: mult * mods.delayedHit.multiplier, skill: '' },
            });
          }
        }
      }
    }
    if (!echo && this.rng.chance(mods.echoChance + c.stat('echoChance'))) {
      const again = target !== null && target.alive ? target : this.nearestEnemy(c, this.range(c));
      if (again !== null || sk.multiplier === undefined)
        this.cast(c, sid, again, scale, true, true);
    }
  }

  private skillTargets(c: Combatant, sk: Skill, target: Combatant, mods: RuneMods): Combatant[] {
    switch (sk.target ?? 'single') {
      case 'single': {
        const out = [target];
        const n = mods.projectiles;
        if (n > 1) {
          const o = this.origin(c);
          const others = this.enemiesNear(c, o, this.range(c)).sort(
            (a, b) => Math.abs(a.x - o) - Math.abs(b.x - o),
          );
          for (const e of others) {
            if (out.length >= n) break;
            if (!out.includes(e)) out.push(e);
          }
          while (out.length < n) out.push(target);
        }
        return out;
      }
      case 'aoe':
        return this.enemiesNear(c, target.x, (sk.aoeRadius ?? 1) + mods.aoeRadiusAdd);
      case 'chain': {
        const out = [target];
        const radius = this.cfg.field.chainRadius;
        const count = sk.chainTargets ?? 1;
        let last = target;
        while (out.length < count) {
          let next: Combatant | null = null;
          let best = Infinity;
          for (const e of this.enemiesNear(c, last.x, radius)) {
            const d = Math.abs(e.x - last.x);
            if (!out.includes(e) && d < best) {
              next = e;
              best = d;
            }
          }
          if (next === null) break;
          out.push(next);
          last = next;
        }
        return out;
      }
      case 'line':
        return this.enemiesNear(c, this.origin(c), this.range(c));
      default:
        return [];
    }
  }

  private runScheduled(): void {
    if (this.scheduled.length === 0) return;
    const due = this.scheduled.filter((s) => s.at <= this.time + EPS);
    if (due.length === 0) return;
    this.scheduled = this.scheduled.filter((s) => s.at > this.time + EPS);
    for (const s of due) {
      const src = this.unit(s.src);
      if (src === null || !src.alive) continue;
      if (s.kind === 'hit') {
        const dst = this.unit(s.dst);
        if (dst !== null && dst.alive) this.deal(src, dst, s.opts);
        continue;
      }
      for (const e of this.enemiesNear(src, s.x, s.radius)) {
        this.applyDamage(src, e, s.amount, 'wind', DOT_DEPTH);
        if (e.side === 'monster') e.x += s.knockback;
      }
      if (s.left > 1) this.scheduled.push({ ...s, left: s.left - 1, at: this.time + 1 });
    }
  }

  // ============================================================== damage

  private power(c: Combatant, dtype: string): number {
    return dtype === 'magic' ? c.stat('matk') : c.stat('atk');
  }

  /**
   * Resolves one hit (GDD 5.2) including reactions (5.4) and the element's status.
   * Returns the damage dealt (0 on a miss).
   */
  deal(src: Combatant, dst: Combatant, opts: DealOpts): number {
    if (!dst.alive) return 0;
    const cfg = this.cfg;
    const dtype = opts.dtype ?? src.damageType;
    const element = opts.element ?? (src.side === 'monster' ? src.element : 'none');
    const depth = opts.depth ?? 0;
    if (dtype === 'physical') {
      if (!this.rng.chance(hitChance(cfg, src.stat('hit'), dst.stat('flee')))) {
        this.emit('miss', { src: src.uid, dst: dst.uid, attack: attackStyle(src, dtype) });
        return 0;
      }
    }
    const reaction = depth === 0 && element !== 'none' ? this.reactionFor(dst, element) : null;
    const raw = this.power(src, dtype) * (opts.mult ?? 1);
    let mods = elementMod(cfg, element, dst.element, dst.race);
    mods *= 1 + damageVsBonus(src.effects, dst.filterView(dtype));
    mods *= 1 + src.stat('damageBonus');
    if (element !== 'none') {
      mods *= 1 + src.stat(`dmg_${element}`);
      mods *= Math.max(0, 1 - dst.stat(`res_${element}`));
    }
    mods *= this.takenMult(dst);
    let defense = dtype === 'magic' ? dst.stat('mdef') : dst.stat('def');
    defense *= 1 - Math.min(1, Math.max(0, src.stat('defIgnore')));
    const mitig = mitigation(cfg, defense);
    let critChance = src.stat('critChance');
    if (dtype === 'magic') critChance += src.stat('magicCrit');
    const low = src.stat('critVsLowHp');
    const crit =
      (reaction !== null && cfg.reactions[reaction].forceCrit === true) ||
      (low > 0 && dst.hpFrac() < low) ||
      this.rng.chance(critChance);
    let dmg = raw * mods * mitig;
    if (crit) dmg *= Math.max(1, src.stat('critDmg'));
    if (opts.basic === true && this.rng.chance(src.stat('basicDoubleChance'))) dmg *= 2;
    dmg *= this.rng.floatRange(cfg.damage.varianceMin, cfg.damage.varianceMax);
    const dealt = this.applyDamage(src, dst, dmg, element, depth);
    this.emit(crit ? 'crit' : 'hit', {
      src: src.uid,
      dst: dst.uid,
      amount: dealt,
      element,
      skill: opts.skill ?? '',
      attack: attackStyle(src, dtype),
    });
    if (depth === 0) {
      const ctx: TriggerCtx = {
        target: dst,
        element,
        amount: dealt,
        skill: opts.skill ?? '',
        level: opts.level ?? 1,
      };
      this.fire(src, 'hit', ctx);
      if (crit) this.fire(src, 'crit', ctx);
    }
    let steal = src.stat('lifesteal') + (opts.leech ?? 0);
    if (dtype === 'physical') steal += src.stat('physicalLifesteal');
    if (steal > 0 && src.alive) this.heal(src, dealt * steal, false);
    if (reaction !== null) this.react(src, dst, reaction, dealt);
    if (depth === 0 && dst.alive && element !== 'none') {
      let chance = opts.statusChance ?? 0;
      if (src.side === 'party') {
        if (chance > 0) chance += src.stat('statusChance');
      } else if (opts.basic === true) {
        chance = cfg.damage.monsterBasicStatusChance;
      }
      const sid = (cfg.statuses.fromElement as Record<string, string | undefined>)[element];
      if (sid !== undefined && this.rng.chance(chance)) {
        this.applyStatus(src, dst, sid, opts.statusStacks ?? 1, -1, 0, dtype);
      }
    }
    return dealt;
  }

  /**
   * Lowers hp (shield first), records damage taken, fires struck / hpBelow / death / kill.
   * depth > 0 skips struck triggers. Returns the amount applied.
   */
  applyDamage(
    src: Combatant | null,
    dst: Combatant,
    amount: number,
    element: string,
    depth = 0,
  ): number {
    if (!dst.alive || !(amount > 0)) return 0;
    let a = amount;
    if (dst.shield > 0) {
      const absorbed = Math.min(dst.shield, a);
      dst.shield -= absorbed;
      a -= absorbed;
    }
    if (dst.hp >= dst.maxHp() - EPS) dst.lastFullHpTime = this.time;
    dst.hp -= a;
    if (src !== null && src.side === 'party') {
      this.totals.damageDealt += amount;
      const owner = src.ownerUid < 0 ? src : this.party.find((c) => c.uid === src.ownerUid);
      if (owner !== undefined) owner.dealt += amount;
    }
    if (dst.side === 'party' && !dst.isSummon) {
      this.takenLog.push([this.time, element, amount]);
      this.totals.damageTaken += amount;
      dst.taken += amount;
    }
    if (depth === 0 && dst.alive) {
      this.emit('struck', { src: src?.uid ?? -1, dst: dst.uid, amount });
      this.fire(dst, 'struck', { target: src, element, amount });
      if (dst.side === 'party' && src !== null) this.triggerRunes(dst, src);
    }
    if (dst.hp > 0) {
      this.checkHpBelow(dst);
      return amount;
    }
    if (dst.alive) this.die(dst, src);
    return amount;
  }

  private dot(c: Combatant, amount: number, element: string): void {
    const m = elementMod(this.cfg, element, c.element, c.race) * this.takenMult(c);
    this.applyDamage(null, c, amount * m, element, DOT_DEPTH);
  }

  /** Damage-taken multiplier from shock and mark. */
  private takenMult(dst: Combatant): number {
    let taken = 1;
    if (dst.hasStatus('shock')) taken += this.statusNum('shock', 'damageTakenPct');
    const mark = dst.statuses.get('mark');
    if (mark !== undefined) taken += mark.value;
    return taken;
  }

  heal(c: Combatant, amount: number, show = true): void {
    if (!c.alive || !(amount > 0)) return;
    let mult = 1 + c.stat('healTaken');
    if (c.hasStatus('curse')) mult += this.statusNum('curse', 'healTakenPct');
    const before = c.hp;
    c.hp = Math.min(c.maxHp(), c.hp + amount * Math.max(0, mult));
    if (c.hp >= c.maxHp() - EPS) c.lastFullHpTime = this.time;
    if (show && c.hp > before) this.emit('heal', { dst: c.uid, amount: c.hp - before });
  }

  private die(dst: Combatant, killer: Combatant | null): void {
    dst.alive = false;
    dst.hp = 0;
    dst.shield = 0;
    this.emit('death', { uid: dst.uid, id: dst.recordId });
    // statuses stay readable for death / kill / enemyDeath triggers (frost_bloom)
    this.fire(dst, 'death', { target: killer });
    if (killer !== null && killer.alive) {
      this.emit('kill', { src: killer.uid, dst: dst.uid });
      this.fire(killer, 'kill', { target: dst });
    }
    if (dst.side === 'monster') {
      for (const p of this.party) if (p.alive) this.fire(p, 'enemyDeath', { target: dst });
    }
    dst.statuses.clear();
    if (dst.side === 'party' && dst.isSummon) return;
    if (dst.side === 'party') {
      this.totals.deaths += 1;
      dst.deaths += 1;
      dst.reviveAt = this.time + this.cfg.death.reviveSec;
      dst.burstDeath = this.time - dst.lastFullHpTime <= this.cfg.death.burstWindowSec + 1e-9;
      return;
    }
    this.onMonsterKilled(dst);
  }

  private onMonsterKilled(m: Combatant): void {
    const t = this.totals;
    if (m.isSummon) {
      t.summonKills += 1;
      if (!this.cfg.summonRewards) return;
    }
    t.kills += 1;
    inc(t.killsByTier, m.tier);
    inc(t.killsByMonster, m.recordId);
    inc((t.killsByMonsterTier[m.recordId] ??= {}), m.tier);
    if (m.uid === this.bossUid) {
      this.bossUid = -1;
      t.bossKillSeconds.push(Math.round((this.time - this.bossStarted) * 10) / 10);
      if (m.tier === 'mvp') t.mvpKills += 1;
      else t.bossKills += 1;
    } else if (!m.isSummon && (m.tier === 'normal' || m.tier === 'elite')) {
      this.progress += 1;
    }
    t.lootRolls += 1;
    this.emit('loot_roll', { uid: m.uid, id: m.recordId, tier: m.tier });
    this.hooks.onKill?.(m, this);
    const goldFind = (m.economy['goldFind'] ?? 0) + this.partyEconomy('goldFind');
    const g = this.cfg.monster.gold;
    const variance = this.rng.floatRange(g['varianceMin'] ?? 1, g['varianceMax'] ?? 1);
    t.gold += Math.round(m.stat('gold') * variance * (1 + goldFind));
    const xp = m.stat('xp');
    for (const c of this.party) {
      const amount = Math.round(xp * (1 + (c.economy['xpGain'] ?? 0)));
      t.xp += amount;
      this.giveXp(c, amount);
    }
  }

  private giveXp(c: Combatant, amount: number): void {
    const ch = c.character;
    if (!this.grantXp || ch === null) return;
    const gained = addXp(ch, this.data, amount);
    if (gained <= 0) return;
    this.totals.levelUps += gained;
    if (this.autoBuild) {
      // one step at a time toward the plan (recruit → base at Lv 10 → advanced at Lv 50)
      const next = c.planClass === '' ? null : nextClassToward(this.data, ch.classId, c.planClass);
      if (next !== null && canPromote(ch, this.data, next) === null) promote(ch, this.data, next);
      autoAllocateAttributes(ch, this.data);
      autoLearnSkills(ch, this.data);
    }
    const rowBefore = c.row;
    this.refreshMember(c);
    if (c.row !== rowBefore) this.placeParty();
    this.emit('level_up', { uid: c.uid, level: ch.level, class: ch.classId });
  }

  private revive(c: Combatant): void {
    c.alive = true;
    c.burstDeath = false;
    c.hpBelowFired.clear();
    c.reviveAt = -1;
    c.hp = c.maxHp();
    c.lastFullHpTime = this.time;
    c.statuses.clear();
    c.disabledFor = 0;
    c.nextAction = 0;
    this.emit('revive', { uid: c.uid });
  }

  // ============================================================== statuses / reactions

  /**
   * Applies a status. duration <= 0 uses statuses.durationSec. burn / poison remember the
   * strongest applier's atk / matk as their damage base.
   */
  applyStatus(
    src: Combatant | null,
    dst: Combatant,
    sid: string,
    stacks: number,
    duration: number,
    value: number,
    dtype = '',
  ): void {
    if (!dst.alive) return;
    const dur = duration > 0 ? duration : this.cfg.statuses.durationSec;
    const cur = dst.statuses.get(sid) ?? { stacks: 0, remaining: 0, power: 0, value: 0 };
    cur.remaining = Math.max(cur.remaining, dur);
    cur.value = Math.max(cur.value, value);
    if (src !== null) {
      let power = this.power(src, dtype !== '' ? dtype : src.damageType);
      // poisonDamage (M18 toxin_lore): the applier's per-stack poison damage
      if (sid === 'poison') power *= Math.max(0, 1 + src.stat('poisonDamage'));
      cur.power = Math.max(cur.power, power);
    }
    let n = cur.stacks + Math.max(1, stacks);
    switch (sid) {
      case 'poison':
        n = Math.min(n, this.statusNum('poison', 'maxStacks'));
        break;
      case 'freeze':
        if (n >= this.statusNum('freeze', 'freezeAtStacks')) {
          n = 0;
          dst.disabledFor = Math.max(dst.disabledFor, this.statusNum('freeze', 'freezeSec'));
        }
        break;
      case 'bind':
        dst.disabledFor = Math.max(
          dst.disabledFor,
          duration > 0 ? duration : this.statusNum('bind', 'rootSec'),
        );
        break;
      case 'stun':
        dst.disabledFor = Math.max(dst.disabledFor, dur);
        break;
    }
    cur.stacks = n;
    dst.statuses.set(sid, cur);
    this.emit('status', { dst: dst.uid, status: sid, stacks: n });
  }

  /** The reaction an incoming element would trigger on dst, or null (GDD 5.4 order). */
  reactionFor(dst: Combatant, element: string): ReactionId | null {
    for (const rid of REACTION_IDS) {
      const r = this.cfg.reactions[rid];
      if (r.element === element && dst.hasStatus(r.status)) return rid;
    }
    return null;
  }

  /** Consumes the status and applies the reaction (twice on a reactionEcho roll). */
  private react(src: Combatant, dst: Combatant, rid: ReactionId, dealt: number): void {
    const r = this.cfg.reactions[rid];
    const stacks = dst.statuses.get(r.status)?.stacks ?? 0;
    dst.statuses.delete(r.status);
    const times = this.rng.chance(src.stat('reactionEcho')) ? 2 : 1;
    for (let n = 0; n < times; n++) {
      inc(this.totals.reactions, rid);
      this.emit('reaction', { id: rid, src: src.uid, dst: dst.uid, echo: n > 0 });
      this.reactionEffect(src, dst, rid, dealt, stacks);
    }
  }

  /** Reaction damage is a share of this hit's (already mitigated) damage; it never chains. */
  private reactionEffect(
    src: Combatant,
    dst: Combatant,
    rid: ReactionId,
    dealt: number,
    stacks: number,
  ): void {
    const r = this.cfg.reactions[rid];
    const n = (k: string): number => {
      const v = (r as Record<string, unknown>)[k];
      return typeof v === 'number' ? v : 0;
    };
    switch (rid) {
      case 'steam_burst':
        for (const e of this.enemiesNear(src, dst.x, n('radius'))) {
          this.applyDamage(src, e, dealt * n('multiplier'), 'fire', 1);
        }
        break;
      case 'shatter':
        break; // forced crit, handled in deal()
      case 'toxic_ignite':
        this.applyDamage(src, dst, dealt * n('perStack') * Math.max(1, stacks), 'poison', 1);
        break;
      case 'conduct': {
        const others = this.enemiesNear(src, dst.x, this.cfg.field.conductRadius)
          .filter((e) => e !== dst)
          .sort((a, b) => Math.abs(a.x - dst.x) - Math.abs(b.x - dst.x));
        for (const e of others.slice(0, Math.round(n('targets')))) {
          this.applyDamage(src, e, dealt * n('share'), 'lightning', 1);
        }
        break;
      }
      case 'purify':
        this.applyDamage(src, dst, dealt * n('multiplier'), 'holy', 1);
        break;
      case 'gale':
        this.scheduled.push({
          at: this.time + 1,
          kind: 'zone',
          src: src.uid,
          x: dst.x,
          radius: n('radius'),
          amount: dealt * n('multiplier'),
          knockback: n('knockback'),
          left: Math.round(n('durationSec')),
        });
        break;
    }
  }

  // ============================================================== triggers

  /**
   * Fires owner's trigger effects for event `on`. A skill's own trigger effects fire only
   * for that skill's cast / hits. Nested trigger actions stop at MAX_TRIGGER_DEPTH.
   */
  private fire(owner: Combatant, on: string, ctx: TriggerCtx): void {
    if (this.actionDepth >= MAX_TRIGGER_DEPTH) return;
    for (const entry of owner.effects.triggers) {
      this.tryTrigger(owner, entry.effect, entry.level, entry.source, on, ctx);
    }
    const sid = ctx.skill ?? '';
    if (sid !== '' && (on === 'skillCast' || on === 'hit')) {
      const sk = this.data.skills.get(sid);
      for (const e of sk?.effects ?? []) {
        if (e.kind === 'trigger')
          this.tryTrigger(owner, e, ctx.level ?? 1, `skill:${sid}`, on, ctx);
      }
    }
  }

  private triggerKey(source: string, on: string, e: TriggerEffect): string {
    let k = this.triggerKeys.get(e);
    if (k === undefined) {
      k = JSON.stringify(e);
      this.triggerKeys.set(e, k);
    }
    return `${source}|${on}|${k}`;
  }

  private tryTrigger(
    owner: Combatant,
    e: TriggerEffect,
    level: number,
    source: string,
    on: string,
    ctx: TriggerCtx,
  ): void {
    if (e.on !== on || on === 'hpBelow') return;
    const w = e.when;
    if (w !== undefined) {
      if (w.attackKind !== undefined) {
        const isSkill = (ctx.skill ?? '') !== '';
        if (isSkill !== (w.attackKind === 'skill')) return;
      }
      if (w.attackElement !== undefined && ctx.element !== w.attackElement) return;
      if (w.targetStatus !== undefined) {
        if (ctx.target === null || !ctx.target.hasStatus(w.targetStatus)) return;
      }
    }
    const key = this.triggerKey(source, on, e);
    if ((owner.triggerCd.get(key) ?? 0) > 0) return;
    if (e.everyN !== undefined) {
      const n = (owner.triggerCount.get(key) ?? 0) + 1;
      owner.triggerCount.set(key, n);
      if (n % e.everyN !== 0) return;
    }
    if (!this.rng.chance(valueAt(e.chance, level))) return;
    if (e.cooldownSec !== undefined) owner.triggerCd.set(key, e.cooldownSec);
    this.doAction(owner, e.action, level, ctx);
    this.emitFx(owner, e);
  }

  /** Display cue of a trigger that fired (no rng, no state: script `ability`). */
  private emitFx(owner: Combatant, e: TriggerEffect): void {
    if (e.fx === undefined) return;
    const a = e.action as {
      do: string;
      durationSec?: number;
      summonId?: string;
      count?: number;
      status?: string;
      stacks?: number;
      target?: string;
    };
    // a summoning cue also names what it brings, how many and for how long (display only)
    const summon =
      a.do === 'summon' && a.summonId !== undefined
        ? { summonId: a.summonId, count: a.count ?? 1 }
        : {};
    let durationSec = a.durationSec ?? 0;
    // M25: a whole-party status cue with explicit stacks (hrimthurs_king's frost stomp) also
    // carries the stacks the party now holds; when the stacks just froze the party, the full
    // count and the freeze time instead (display only: reads state, no rng)
    let toll = {};
    if (a.do === 'applyStatus' && a.stacks !== undefined && a.target === 'all') {
      const sid = a.status ?? '';
      const held = this.enemies(owner)
        .filter((c) => c.alive)
        .map((c) => c.statuses.get(sid)?.stacks ?? 0);
      let stacks = held.length > 0 ? Math.max(...held) : 0;
      if (sid === 'freeze' && held.length > 0 && stacks === 0) {
        stacks = this.statusNum('freeze', 'freezeAtStacks');
        durationSec = this.statusNum('freeze', 'freezeSec');
      }
      toll = { status: sid, stacks };
    }
    this.emit('ability', {
      src: owner.uid,
      id: owner.recordId,
      fx: e.fx,
      durationSec,
      ...summon,
      ...toll,
    });
  }

  /**
   * hpBelow triggers fire once when hp drops under the threshold; re-arm above it. With
   * cooldownSec, a crossing during the cooldown is not consumed: it fires once the cooldown
   * is over and hp is still under the threshold at the next hit (no heal loop faster than it).
   */
  private checkHpBelow(c: Combatant): void {
    for (const entry of c.effects.triggers) {
      const e = entry.effect;
      if (e.on !== 'hpBelow') continue;
      const th = e.threshold ?? 0;
      // one key per trigger: two hpBelow triggers of one source at the same threshold
      // (sand_whale_saha's dive + slam) both fire
      const key = this.triggerKey(entry.source, 'hpBelow', e);
      if (c.hpBelowFired.has(key)) {
        if (c.hpFrac() >= th) c.hpBelowFired.delete(key);
        continue;
      }
      if (c.hpFrac() < th) {
        const cdKey = `${key}|hpBelow`;
        if ((c.triggerCd.get(cdKey) ?? 0) > 0) continue;
        c.hpBelowFired.add(key);
        if (this.rng.chance(valueAt(e.chance, entry.level))) {
          if (e.cooldownSec !== undefined) c.triggerCd.set(cdKey, e.cooldownSec);
          this.doAction(c, e.action, entry.level, { target: null });
          this.emitFx(c, e);
        }
      }
    }
  }

  /** Trigger rune: when struck, a chance to cast the skill (still needs cooldown and MP). */
  private triggerRunes(c: Combatant, attacker: Combatant): void {
    const ch = c.character;
    if (!c.alive || ch === null) return;
    for (const [sid, mods] of c.runeMods) {
      if (mods.triggerOn?.on !== 'struck') continue;
      const sk = this.data.skills.get(sid);
      const lv = skillLevel(ch, sid);
      if (sk === undefined || lv <= 0 || (c.cooldowns.get(sid) ?? 0) > 0) continue;
      if (c.mp < this.mpCost(sk, lv)) continue;
      if (this.rng.chance(mods.triggerOn.chance)) {
        const tgt = attacker.alive ? attacker : this.nearestEnemy(c, this.range(c));
        if (tgt !== null) this.cast(c, sid, tgt, 1, false, false);
      }
    }
  }

  private doAction(owner: Combatant, a: Action, level: number, ctx: TriggerCtx): void {
    this.actionDepth += 1;
    try {
      this.runAction(owner, a, level, ctx);
    } finally {
      this.actionDepth -= 1;
    }
  }

  private runAction(owner: Combatant, a: Action, level: number, ctx: TriggerCtx): void {
    const tgt = ctx.target;
    switch (a.do) {
      case 'damage': {
        const opts: DealOpts = {
          mult: valueAt(a.multiplier, level),
          dtype: a.damageType ?? owner.damageType,
          element: a.element,
          depth: 1,
        };
        if (a.target === 'aoe') {
          const cx = tgt !== null ? tgt.x : owner.x;
          for (const e of this.enemiesNear(owner, cx, a.radius ?? 1)) this.deal(owner, e, opts);
        } else if (tgt !== null && tgt.alive && tgt.side !== owner.side) {
          this.deal(owner, tgt, opts);
        }
        break;
      }
      case 'applyStatus': {
        const val = a.value === undefined ? 0 : valueAt(a.value, level);
        let list: Combatant[] = [];
        switch (a.target ?? 'self_target') {
          case 'self':
            list = [owner];
            break;
          case 'aoe':
            list = this.enemiesNear(owner, tgt !== null ? tgt.x : owner.x, a.radius ?? 1);
            break;
          case 'all':
            list = this.enemies(owner).filter((e) => e.alive);
            break;
          default:
            if (tgt !== null) list = [tgt];
        }
        for (const t of list) {
          this.applyStatus(owner, t, a.status, a.stacks ?? 1, a.durationSec ?? -1, val);
        }
        break;
      }
      case 'heal': {
        // healPower (M18 devotion): the healer's outgoing heals; healTaken still applies
        const pct = valueAt(a.percentMaxHp, level) * Math.max(0, 1 + owner.stat('healPower'));
        if (a.target === 'party') {
          for (const al of this.alliesOf(owner)) this.heal(al, al.maxHp() * pct);
        } else {
          this.heal(owner, owner.maxHp() * pct);
        }
        break;
      }
      case 'summon': {
        if (owner.side === 'party' && a.summonId in this.cfg.summons) {
          const scale = a.power === undefined ? 1 : valueAt(a.power, level);
          for (let i = 0; i < (a.count ?? 1); i++) {
            this.partySummon(owner, a.summonId, a.durationSec, scale);
          }
          break;
        }
        if (!this.data.monsters.has(a.summonId)) return;
        const count = a.count ?? 1;
        for (let i = 0; i < count; i++) {
          const s = this.spawn(a.summonId, owner.x + 0.5 * (i + 1));
          s.isSummon = true;
          s.ownerUid = owner.uid;
          s.expireAt = this.time + a.durationSec;
          if (owner.side === 'party') {
            this.monsters.splice(this.monsters.indexOf(s), 1);
            s.side = 'party';
            s.x = this.frontX;
            s.nextAction = 0;
            this.allies.push(s);
          }
        }
        break;
      }
      case 'buff': {
        const who = a.target === 'party' ? this.alliesOf(owner).filter((x) => x.alive) : [owner];
        const skill = ctx.skill ?? '';
        const source = a.id ?? (skill !== '' ? skill : 'buff');
        const maxStacks = a.maxStacks ?? 1;
        for (const t of who) {
          let stacks = 1;
          for (let i = t.buffs.length - 1; i >= 0; i--) {
            const b = t.buffs[i];
            if (b !== undefined && b.source === source) {
              stacks = Math.min((b.stacks ?? 1) + 1, maxStacks);
              t.buffs.splice(i, 1);
            }
          }
          let effect = a.effect;
          if (stacks > 1 && 'value' in effect) {
            effect = { ...effect, value: valueAt(effect.value, level) * stacks } as typeof effect;
          }
          t.buffs.push({ effect, level, source, stacks, remainingSec: a.durationSec });
          this.refreshStats(t);
        }
        break;
      }
      case 'removeBuff': {
        const before = owner.buffs.length;
        owner.buffs = owner.buffs.filter((b) => b.source !== a.id);
        if (owner.buffs.length !== before) this.refreshStats(owner);
        break;
      }
      case 'extraLootRoll':
        this.totals.extraLootRolls += 1;
        this.emit('loot_roll', { uid: tgt?.uid ?? -1, extra: true });
        if (tgt !== null && tgt.side === 'monster' && !tgt.isSummon) {
          this.hooks.onExtraLootRoll?.(tgt, this);
        }
        break;
      case 'shield': {
        const amount = owner.stat(a.scale) * valueAt(a.multiplier, level);
        const targets = a.target === 'party' ? this.alliesOf(owner) : [owner];
        for (const t of targets) {
          if (!t.alive) continue;
          t.shield = Math.max(t.shield, amount);
          // a timed shield (durationSec) is gone when it runs out; untimed ones stay
          t.shieldFor = a.durationSec === undefined ? -1 : a.durationSec;
        }
        break;
      }
    }
  }

  // ============================================================== boss timeout / wipe

  private checkBossTimeout(): void {
    if (this.bossUid < 0) return;
    if (this.time - this.bossStarted <= this.bossTimeoutSec) return;
    this.stuck('low_damage');
  }

  /** GDD 5.5 priority: burst_death > resist_gap > low_damage. */
  private checkWipe(): void {
    if (this.party.length === 0 || this.party.some((c) => c.alive)) return;
    this.totals.wipes += 1;
    let reason: StuckReason = 'low_damage';
    if (this.party.some((c) => c.burstDeath)) {
      reason = 'burst_death';
    } else {
      const byEl = new Map<string, number>();
      let total = 0;
      for (const [, el, amt] of this.takenLog) {
        byEl.set(el, (byEl.get(el) ?? 0) + amt);
        total += amt;
      }
      const share = this.cfg.death.resistGapShare;
      for (const [el, amt] of byEl) {
        if (el !== 'none' && total > 0 && amt / total >= share) reason = 'resist_gap';
      }
    }
    this.emit('wipe', { reason });
    this.stuck(reason);
  }

  /**
   * Records a stuck reason, clears the field, revives the party at full hp and (when
   * retreatOnWipe) falls back to the map's unlockAfter.
   */
  private stuck(reason: StuckReason): void {
    this.lastStuckReason = reason;
    inc(this.totals.stuck, reason);
    this.emit('stuck', { reason, map: this.mapId });
    this.takenLog = [];
    if (this.retreatOnWipe && this.map.unlockAfter !== undefined) {
      this.setMap(this.map.unlockAfter);
    } else {
      this.monsters = [];
      this.scheduled = [];
      this.progress = 0;
      this.bossUid = -1;
      this.waveDelay = this.cfg.wave.nextWaveDelaySec;
    }
    this.allies = [];
    for (const c of this.party) {
      c.buffs = [];
      this.revive(c);
      this.refreshMember(c, true);
    }
  }
}

/** M23 display style of an attack: magic = cast, else the attacker's ranged flag. */
function attackStyle(src: Combatant, dtype: string): 'melee' | 'ranged' | 'cast' {
  if (dtype === 'magic') return 'cast';
  return src.ranged ? 'ranged' : 'melee';
}

function isHealSkill(sk: Skill): boolean {
  return (sk.effects ?? []).some((e) => e.kind === 'trigger' && e.action.do === 'heal');
}
