/**
 * Validates every src/data/*.json against its zod schema (ROADMAP M1).
 * M0 stub: there is no data yet, so it only reports what it found.
 */
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dataDir = fileURLToPath(new URL('../src/data/', import.meta.url));
const files = readdirSync(dataDir).filter((f) => f.endsWith('.json'));
console.log(`validate: ${files.length} data file(s) found; schema validation arrives in M1.`);
