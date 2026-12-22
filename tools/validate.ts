// Data validation. M0: every packages/core/data/*.json must parse.
// M1 replaces this with the zod schemas and foreign-key checks.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = resolve(fileURLToPath(new URL('../packages/core/data', import.meta.url)));
const errors: string[] = [];
const counts: string[] = [];
for (const name of readdirSync(DATA)
  .filter((n) => n.endsWith('.json'))
  .sort()) {
  try {
    const v: unknown = JSON.parse(readFileSync(join(DATA, name), 'utf8'));
    counts.push(`${name.replace('.json', '')}=${Array.isArray(v) ? v.length : 1}`);
  } catch (e) {
    errors.push(`${name}: ${(e as Error).message}`);
  }
}
if (errors.length > 0) {
  console.error(`validate: ${errors.length} error(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log(`validate: OK (${counts.join(', ')})`);
