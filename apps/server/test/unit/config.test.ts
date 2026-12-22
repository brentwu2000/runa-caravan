import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { loadGameData } from '../../src/gameData.js';
import { unlockedMapsFor } from '../../src/services/player.js';

const base = {
  DATABASE_URL: 'postgresql://x@localhost/x',
  REDIS_URL: 'redis://localhost:6379/0',
  JWT_SECRET: 's'.repeat(32),
};

describe('config', () => {
  it('parses the environment with defaults', () => {
    const c = loadConfig(base);
    expect(c.nodeEnv).toBe('development');
    expect(c.port).toBe(3000);
    expect(c.steam).toBeUndefined();
    expect(loadConfig({ ...base, STEAM_WEB_API_KEY: 'k', STEAM_APP_ID: '1' }).steam).toEqual({
      apiKey: 'k',
      appId: '1',
    });
  });

  it('rejects short secrets without echoing them', () => {
    expect(() => loadConfig({ ...base, JWT_SECRET: 'tiny-secret' })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ ...base, JWT_SECRET: 'tiny-secret' })).not.toThrow(/tiny-secret/);
    expect(() => loadConfig({ REDIS_URL: 'r', JWT_SECRET: 's'.repeat(32) })).toThrow(
      /DATABASE_URL/,
    );
  });
});

describe('ALLOW_GUEST_LOGIN (load-test switch)', () => {
  it('is off unless exactly "1" and rejects anything else', () => {
    expect(loadConfig({ ...base, NODE_ENV: 'production' }).allowGuestLogin).toBe(false);
    expect(loadConfig({ ...base, ALLOW_GUEST_LOGIN: '0' }).allowGuestLogin).toBe(false);
    expect(loadConfig({ ...base, ALLOW_GUEST_LOGIN: '1' }).allowGuestLogin).toBe(true);
    expect(() => loadConfig({ ...base, ALLOW_GUEST_LOGIN: 'true' })).toThrow(/ALLOW_GUEST_LOGIN/);
  });

  it('has bounded shutdown timeouts', () => {
    expect(loadConfig(base).shutdownTimeoutMs).toBe(15_000);
    expect(loadConfig(base).shutdownDrainDelayMs).toBe(0);
    expect(() => loadConfig({ ...base, SHUTDOWN_TIMEOUT_MS: '0' })).toThrow(/SHUTDOWN_TIMEOUT_MS/);
  });
});

describe('map unlocking', () => {
  it('opens maps along unlockAfter once the level reaches their minimum', () => {
    const { data } = loadGameData();
    expect(unlockedMapsFor(data, ['wheatfield_1'], 1)).toEqual(['wheatfield_1']);
    expect(unlockedMapsFor(data, ['wheatfield_1'], 10)).toEqual([
      'wheatfield_1',
      'wheatfield_2',
      'wheatfield_3',
    ]);
  });
});
