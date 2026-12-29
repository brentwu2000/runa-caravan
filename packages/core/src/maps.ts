// Map unlocking and content gating (GDD 7, ROADMAP M19). Pure: the server keeps the
// unlocked list per player; these functions only decide what it should contain.
// - A map opens once its unlockAfter map is open and the party's highest level reaches
//   the map's levelRange[0] (DECISIONS: map unlocking).
// - Content gating (M18 flag, M19 regions): while online.content.demo is on, a map whose
//   region has a releaseGate listed in demoLockedGates never opens, cannot be entered and
//   its MVP is not scheduled.
import type { GameData } from './data.js';

/** Whether `mapId` is locked by content gating (unknown maps are not gated). */
export function mapGated(data: GameData, mapId: string): boolean {
  const map = data.maps.get(mapId);
  if (map === undefined) return false;
  const gate = data.regions.get(map.regionId)?.releaseGate;
  const content = data.online.content;
  return content.demo && gate !== undefined && content.demoLockedGates.includes(gate);
}

/**
 * The unlocked list after reaching `level`: `current` plus every map whose unlockAfter is
 * open and whose levelRange[0] <= level, repeated until nothing changes. Gated maps are
 * never added (ones already in `current` stay listed; entering them is refused). Data order.
 */
export function unlockedMaps(data: GameData, current: readonly string[], level: number): string[] {
  const open = new Set(current);
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of data.maps.values()) {
      if (open.has(m.id) || mapGated(data, m.id)) continue;
      const prevOpen = m.unlockAfter === undefined || open.has(m.unlockAfter);
      if (prevOpen && level >= m.levelRange[0]) {
        open.add(m.id);
        changed = true;
      }
    }
  }
  return [...data.maps.keys()].filter((id) => open.has(id));
}

export type MapEntryError = 'unknown_map' | 'map_gated' | 'map_locked';

/** Why the party may not enter `mapId` with this unlocked list, or null when it may. */
export function canEnterMap(
  data: GameData,
  unlocked: readonly string[],
  mapId: string,
): MapEntryError | null {
  if (!data.maps.has(mapId)) return 'unknown_map';
  if (mapGated(data, mapId)) return 'map_gated';
  if (!unlocked.includes(mapId)) return 'map_locked';
  return null;
}

/** Maps with an MVP the server schedules (gated maps left out): mapId -> mvpId, data order. */
export function scheduledMvpMaps(data: GameData): Map<string, string> {
  const out = new Map<string, string>();
  for (const [id, m] of data.maps) {
    if (m.mvpId !== undefined && !mapGated(data, id)) out.set(id, m.mvpId);
  }
  return out;
}
