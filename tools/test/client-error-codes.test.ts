// Every API error code the server can send has a zh-TW message in the client table
// (client/scripts/ui/error_messages.gd), so the panel never shows a raw code.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === 'generated') return [];
    return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith('.ts') ? [p] : [];
  });
}

function serverCodes(): Set<string> {
  const codes = new Set<string>();
  const patterns = [
    /new AppError\(\s*\d+,\s*'([A-Z][A-Z0-9_]*)'/g,
    /\[\s*\d+,\s*'([A-Z][A-Z0-9_]*)'/g,
  ];
  for (const f of tsFiles(join(ROOT, 'apps/server/src'))) {
    const src = readFileSync(f, 'utf8');
    for (const re of patterns) for (const m of src.matchAll(re)) codes.add(m[1] ?? '');
  }
  // core CharacterError values reach the API upper-cased (services/resources.ts)
  const character = readFileSync(join(ROOT, 'packages/core/src/character.ts'), 'utf8');
  const union = /export type CharacterError =([^;]*);/.exec(character)?.[1] ?? '';
  for (const m of union.matchAll(/'([a-z_]+)'/g)) {
    const e = m[1] ?? '';
    codes.add(e === 'max_level' ? 'SKILL_MAX_LEVEL' : e.toUpperCase());
  }
  return codes;
}

describe('client error messages', () => {
  it('cover every server error code', () => {
    const table = readFileSync(join(ROOT, 'client/scripts/ui/error_messages.gd'), 'utf8');
    const codes = [...serverCodes()];
    expect(codes.length).toBeGreaterThan(40);
    expect(codes.filter((c) => !table.includes(`"${c}":`))).toEqual([]);
  });
});
