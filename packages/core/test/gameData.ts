// Test helper: real data files as JSON modules (core tests may not import node:fs).
import affixes from '../data/affixes.json' with { type: 'json' };
import attributePassives from '../data/attribute_passives.json' with { type: 'json' };
import cards from '../data/cards.json' with { type: 'json' };
import classes from '../data/classes.json' with { type: 'json' };
import combat from '../data/combat.json' with { type: 'json' };
import dropTables from '../data/drop_tables.json' with { type: 'json' };
import items from '../data/items.json' with { type: 'json' };
import legendaries from '../data/legendaries.json' with { type: 'json' };
import loot from '../data/loot.json' with { type: 'json' };
import maps from '../data/maps.json' with { type: 'json' };
import online from '../data/online.json' with { type: 'json' };
import monsters from '../data/monsters.json' with { type: 'json' };
import progression from '../data/progression.json' with { type: 'json' };
import regions from '../data/regions.json' with { type: 'json' };
import runes from '../data/runes.json' with { type: 'json' };
import skills from '../data/skills.json' with { type: 'json' };
import { parseGameData, type GameData } from '../src/index.js';

const RAW: Readonly<Record<string, unknown>> = {
  'affixes.json': affixes,
  'attribute_passives.json': attributePassives,
  'cards.json': cards,
  'classes.json': classes,
  'combat.json': combat,
  'drop_tables.json': dropTables,
  'items.json': items,
  'legendaries.json': legendaries,
  'loot.json': loot,
  'maps.json': maps,
  'online.json': online,
  'monsters.json': monsters,
  'progression.json': progression,
  'regions.json': regions,
  'runes.json': runes,
  'skills.json': skills,
};

/** Validated GameData from the real data files; `mutate` may edit a deep copy first. */
export function loadGameData(mutate?: (files: Record<string, unknown>) => void): GameData {
  const files = JSON.parse(JSON.stringify(RAW)) as Record<string, unknown>;
  mutate?.(files);
  const { data, errors } = parseGameData(files);
  if (data === null) throw new Error(`invalid test data:\n${errors.join('\n')}`);
  return data;
}
