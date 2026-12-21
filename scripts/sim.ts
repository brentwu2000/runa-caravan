/**
 * Headless balance simulator (ROADMAP M3).
 * M0 stub: parses arguments and echoes them.
 *   npm run sim -- --party=blade_guard,arcanist,ranger --map=wheatfield_1 --hours=1 --seed=42
 */
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    party: { type: 'string', default: 'blade_guard,arcanist,ranger' },
    map: { type: 'string', default: 'wheatfield_1' },
    hours: { type: 'string', default: '1' },
    seed: { type: 'string', default: '42' },
    level: { type: 'string' },
    gear: { type: 'string', default: 'white' },
  },
  strict: true,
});

console.log('sim (stub, implemented in M3):', JSON.stringify(values));
