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

// Admin-only routes (/v1/admin/*) never reach the game client.
const ADMIN_ONLY = new Set([
  'ADMIN_UNAUTHORIZED',
  'MUTE_DURATION_INVALID',
  'ACCOUNT_NOT_FOUND',
  'MVP_ALREADY_ACTIVE',
  'NOT_AN_MVP_MAP',
]);

// Server codes whose zh-TW messages have not reached the client yet. Empty: the M11
// client half covers the guild and guild boss codes. The test fails if a listed code is
// already covered.
const PENDING_CLIENT_M11 = new Set<string>([]);

// M12 marketplace codes: empty, the M12 client half (market page) covers them.
const PENDING_CLIENT_M12 = new Set<string>([]);
// M18 content gating: empty, the M18 client half covers CLASS_GATED.
const PENDING_CLIENT_M18 = new Set<string>([]);
// M19 content gating of region 3: the M19 client step adds MAP_GATED.
const PENDING_CLIENT_M19 = new Set<string>(['MAP_GATED']);
const PENDING = new Set([
  ...PENDING_CLIENT_M11,
  ...PENDING_CLIENT_M12,
  ...PENDING_CLIENT_M18,
  ...PENDING_CLIENT_M19,
]);

describe('client error messages', () => {
  it('cover every server error code', () => {
    const table = readFileSync(join(ROOT, 'client/scripts/ui/error_messages.gd'), 'utf8');
    const codes = [...serverCodes()];
    expect(codes.length).toBeGreaterThan(40);
    const missing = codes.filter((c) => !table.includes(`"${c}":`));
    expect(missing.filter((c) => !ADMIN_ONLY.has(c) && !PENDING.has(c))).toEqual([]);
    // a pending code that the client already covers must leave the pending list
    expect([...PENDING].filter((c) => !missing.includes(c))).toEqual([]);
  });
});
