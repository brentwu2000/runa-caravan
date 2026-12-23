import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { ipSubject } from '../../src/middleware/rateLimit.js';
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

describe('DEMO_GUEST_LOGIN (public demo)', () => {
  it('is off unless exactly "1", has limits, and rejects invalid values', () => {
    expect(loadConfig({ ...base, NODE_ENV: 'production' }).demoGuest).toBeUndefined();
    expect(loadConfig({ ...base, DEMO_GUEST_LOGIN: '0' }).demoGuest).toBeUndefined();
    expect(loadConfig({ ...base, DEMO_GUEST_LOGIN: '1' }).demoGuest).toEqual({
      perIpHour: 5,
      max: 5000,
    });
    expect(
      loadConfig({
        ...base,
        DEMO_GUEST_LOGIN: '1',
        DEMO_GUEST_PER_IP_HOUR: '3',
        DEMO_GUEST_MAX: '100',
      }).demoGuest,
    ).toEqual({ perIpHour: 3, max: 100 });
    expect(() => loadConfig({ ...base, DEMO_GUEST_LOGIN: 'true' })).toThrow(/DEMO_GUEST_LOGIN/);
    expect(() => loadConfig({ ...base, DEMO_GUEST_LOGIN: 'yes' })).toThrow(/DEMO_GUEST_LOGIN/);
    expect(() => loadConfig({ ...base, DEMO_GUEST_PER_IP_HOUR: '0' })).toThrow(
      /DEMO_GUEST_PER_IP_HOUR/,
    );
    expect(() => loadConfig({ ...base, DEMO_GUEST_MAX: 'many' })).toThrow(/DEMO_GUEST_MAX/);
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

describe('ipSubject (rate-limit key per client)', () => {
  it('keeps IPv4 and groups IPv6 by /64', () => {
    expect(ipSubject('203.0.113.7')).toBe('203.0.113.7');
    expect(ipSubject('::ffff:203.0.113.7')).toBe('::ffff:203.0.113.7');
    expect(ipSubject('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
    expect(ipSubject('2001:0DB8:0001:0002:abcd:0:0:99')).toBe('2001:db8:1:2::/64');
    expect(ipSubject('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ipSubject('::1')).toBe('0:0:0:0::/64');
    expect(ipSubject('fe80::1%en0')).toBe('fe80:0:0:0::/64');
  });

  it('DEV_CLOCK_OFFSET_MS: parsed outside production, refused in production', () => {
    expect(loadConfig({ ...base, DEV_CLOCK_OFFSET_MS: '86400000' }).devClockOffsetMs).toBe(
      86_400_000,
    );
    expect(loadConfig(base).devClockOffsetMs).toBeUndefined();
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', DEV_CLOCK_OFFSET_MS: '0' })).toThrow(
      /not allowed in production/,
    );
  });
});
