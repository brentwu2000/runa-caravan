// Efficiency cache (GDD 11.1, ARCHITECTURE 6): Redis `eff:<loadoutHash>:<mapId>:<dataVersion>`,
// TTL 24 h. The data version in the key retires every entry when game data changes.
// Loadout changes call schedule(): changes within debounceMs (3 s) are merged into one
// background recompute that warms the cache; a settlement that misses the cache computes
// synchronously (single-flight per key inside this process).
import {
  computeEfficiency,
  loadoutHash,
  settleMapChain,
  type Character,
  type Efficiency,
  type GameData,
} from '@rune/core';
import type { Redis } from 'ioredis';

export const EFFICIENCY_TTL_SEC = 24 * 3600;
export const EFFICIENCY_MERGE_MS = 3000;

export interface Loadout {
  party: Character[];
  mapId: string;
}

export class EfficiencyService {
  /** Number of computeEfficiency runs (observability / tests). */
  computeCount = 0;
  private readonly inflight = new Map<string, Promise<Efficiency>>();
  private readonly pending = new Map<
    string,
    { timer: NodeJS.Timeout; load: () => Promise<Loadout | null> }
  >();
  private readonly running = new Set<Promise<void>>();

  constructor(
    private readonly redis: Redis,
    private readonly data: GameData,
    private readonly dataVersion: string,
    private readonly now: () => number,
    private readonly mergeMs = EFFICIENCY_MERGE_MS,
    private readonly onError: (e: unknown) => void = () => undefined,
  ) {}

  key(hash: string, mapId: string): string {
    return `eff:${hash}:${mapId}:${this.dataVersion}`;
  }

  async get(party: readonly Character[], mapId: string): Promise<Efficiency> {
    const hash = loadoutHash(party);
    const key = this.key(hash, mapId);
    const cached = await this.redis.get(key);
    if (cached !== null) return JSON.parse(cached) as Efficiency;
    const running = this.inflight.get(key);
    if (running !== undefined) return running;
    const p = (async (): Promise<Efficiency> => {
      this.computeCount += 1;
      const eff = computeEfficiency(this.data, party, mapId, {
        computedAt: this.now(),
        loadoutHash: hash,
      });
      await this.redis.set(key, JSON.stringify(eff), 'EX', EFFICIENCY_TTL_SEC);
      return eff;
    })();
    this.inflight.set(key, p);
    try {
      return await p;
    } finally {
      this.inflight.delete(key);
    }
  }

  /**
   * Efficiencies settle() may ask for: the current map and, while not clearable, the maps
   * along its unlockAfter chain (stops at the first clearable one, like settle does).
   */
  async forSettle(party: readonly Character[], mapId: string): Promise<Map<string, Efficiency>> {
    const out = new Map<string, Efficiency>();
    for (const id of settleMapChain(this.data, mapId)) {
      const e = await this.get(party, id);
      out.set(id, e);
      if (e.canClear) break;
    }
    return out;
  }

  /**
   * A loadout of `subject` changed: recompute once, mergeMs after the first change; later
   * changes inside the window only replace the loader (the newest state is used).
   */
  schedule(subject: string, load: () => Promise<Loadout | null>): void {
    const existing = this.pending.get(subject);
    if (existing !== undefined) {
      existing.load = load;
      return;
    }
    const entry = {
      load,
      timer: setTimeout(() => {
        this.pending.delete(subject);
        const run = (async (): Promise<void> => {
          const lo = await entry.load();
          if (lo !== null) await this.forSettle(lo.party, lo.mapId);
        })()
          .catch(this.onError)
          .finally(() => this.running.delete(run));
        this.running.add(run);
      }, this.mergeMs),
    };
    entry.timer.unref();
    this.pending.set(subject, entry);
  }

  /** Pending merged recomputes (tests). */
  pendingCount(): number {
    return this.pending.size;
  }

  /** Waits for running recomputes (tests / shutdown). */
  async idle(): Promise<void> {
    await Promise.all([...this.running]);
  }

  async close(): Promise<void> {
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    await this.idle();
  }
}
