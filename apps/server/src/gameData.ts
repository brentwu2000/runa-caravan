// Loads and validates packages/core/data/*.json once at startup. dataVersion changes whenever
// any game value changes, so caches derived from the data (efficiency) can key on it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, fnv1a64Hex, parseGameData, type GameData } from '@rune/core';

export const CORE_DATA_DIR = fileURLToPath(new URL('../../../packages/core/data', import.meta.url));

export interface LoadedGameData {
  data: GameData;
  /** FNV-1a 64 of the canonical JSON of every data file. */
  version: string;
}

export function loadGameData(dir: string = CORE_DATA_DIR): LoadedGameData {
  const files: Record<string, unknown> = {};
  for (const name of readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort()) {
    files[name] = JSON.parse(readFileSync(join(dir, name), 'utf8'));
  }
  const { data, errors } = parseGameData(files);
  if (data === null) throw new Error(`invalid game data:\n  ${errors.join('\n  ')}`);
  return { data, version: fnv1a64Hex(canonicalJson(files)) };
}
