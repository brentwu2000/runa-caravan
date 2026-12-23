// Shared helpers of the M7 progression APIs: the player's RNG, gold / material charges,
// core error mapping and the party member read model. Nothing here writes on its own; the
// callers run inside a LockedTx and persist the results with stateVersion + 1.
import { Rng, type CharacterError, type GameData } from '@rune/core';
import type { PlayerRow } from '../db/tx.js';
import { AppError } from '../errors.js';
import { toItemDto, type CharacterDto, type ItemDto } from '../routes/common.schema.js';
import { characterDto } from './idle.js';
import type { IdleState } from './player.js';

/** The player's game RNG, resumed from players.rng_state (GDD 11.4). */
export function playerRng(player: PlayerRow): Rng {
  const rng = new Rng(0);
  rng.setState(Number(player.rngState));
  return rng;
}

export function rngColumn(rng: Rng): bigint {
  return BigInt(rng.getState() >>> 0);
}

/** gold - cost, or 409 NOT_ENOUGH_GOLD. */
export function spendGold(gold: bigint, cost: number): bigint {
  const c = BigInt(Math.max(0, Math.round(cost)));
  if (gold < c) throw new AppError(409, 'NOT_ENOUGH_GOLD', 'not enough gold');
  return gold - c;
}

/** materials - cost × times (new object), or 409 NOT_ENOUGH_MATERIALS. */
export function spendMaterials(
  materials: Readonly<Record<string, number>>,
  cost: Readonly<Record<string, number>>,
  times = 1,
): Record<string, number> {
  const out = { ...materials };
  for (const [id, n] of Object.entries(cost)) {
    const need = n * times;
    if (need <= 0) continue;
    const have = out[id] ?? 0;
    if (have < need) {
      throw new AppError(409, 'NOT_ENOUGH_MATERIALS', `needs ${need} ${id}, has ${have}`);
    }
    out[id] = have - need;
  }
  return out;
}

export function hasMaterials(
  materials: Readonly<Record<string, number>>,
  cost: Readonly<Record<string, number>>,
): boolean {
  return Object.entries(cost).every(([id, n]) => (materials[id] ?? 0) >= n);
}

const BAD_REQUEST: ReadonlySet<CharacterError> = new Set<CharacterError>([
  'unknown_attribute',
  'invalid_amount',
  'unknown_class',
  'unknown_skill',
  'unknown_rune',
  'duplicate_rune',
]);

/** Core character errors -> 400 (malformed / unknown id) or 409 (not allowed now). */
export function characterError(e: CharacterError): AppError {
  const code = e === 'max_level' ? 'SKILL_MAX_LEVEL' : e.toUpperCase();
  return new AppError(BAD_REQUEST.has(e) ? 400 : 409, code, e.replaceAll('_', ' '));
}

export type MemberDto = CharacterDto & { equipment: ItemDto[] };

/** Party member as in GET /me (character + equipped items). */
export function memberDto(data: GameData, st: IdleState, index: number): MemberDto {
  const id = st.characterIds[index] ?? '';
  const ch = st.party[index];
  if (ch === undefined) throw new Error(`no party member ${index}`);
  return {
    ...characterDto(data, id, index, ch),
    equipment: st.equipped.filter((e) => e.characterId === id).map((r) => toItemDto(data, r)),
  };
}

/** Index of `characterId` in the party, or 404 CHARACTER_NOT_FOUND. */
export function memberIndex(st: IdleState, characterId: string): number {
  const i = st.characterIds.indexOf(characterId);
  if (i < 0) throw new AppError(404, 'CHARACTER_NOT_FOUND', 'character not found');
  return i;
}
