import { describe, expect, it } from 'vitest';
import { loadGameData } from '../../src/gameData.js';

describe('server', () => {
  it('loads and versions the core game data', () => {
    const g = loadGameData();
    expect(g.data.maps.size).toBeGreaterThan(0);
    expect(g.version).toMatch(/^[0-9a-f]{16}$/);
    expect(loadGameData().version).toBe(g.version);
  });
});
