// Data validation: every packages/core/data/*.json against the zod schemas
// (packages/core/src/schemas.ts), plus duplicate-id and cross-file reference checks.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGameData } from '../packages/core/src/index.js';

const DATA = resolve(fileURLToPath(new URL('../packages/core/data', import.meta.url)));
const files: Record<string, unknown> = {};
const errors: string[] = [];
for (const name of readdirSync(DATA)
  .filter((n) => n.endsWith('.json'))
  .sort()) {
  try {
    files[name] = JSON.parse(readFileSync(join(DATA, name), 'utf8'));
  } catch (e) {
    errors.push(`${name}: JSON parse error: ${(e as Error).message}`);
  }
}

const { data, errors: dataErrors } = parseGameData(files);
errors.push(...dataErrors);
if (errors.length > 0 || data === null) {
  console.error(`validate: ${errors.length} error(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
const counts = Object.entries(data).map(([kind, v]) => `${kind}=${v instanceof Map ? v.size : 1}`);
console.log(`validate: OK (${counts.join(', ')})`);
