import { describe, expect, it } from 'vitest';
import { WebApiSteamVerifier, type FetchLike } from '../../src/auth/steam.js';
import { AppError } from '../../src/errors.js';

function fakeFetch(status: number, body: unknown, seen: string[] = []): FetchLike {
  return (url) => {
    seen.push(url);
    return Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body) });
  };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof AppError ? e.code : 'THROWN';
  }
}

describe('WebApiSteamVerifier (fake Steam responses)', () => {
  it('accepts a valid ticket and calls AuthenticateUserTicket', async () => {
    const seen: string[] = [];
    const v = new WebApiSteamVerifier(
      'KEY',
      '480',
      fakeFetch(
        200,
        {
          response: {
            params: {
              result: 'OK',
              steamid: '76561197960287930',
              ownersteamid: '76561197960287930',
              vacbanned: false,
              publisherbanned: false,
            },
          },
        },
        seen,
      ),
    );
    const id = await v.verify('ABCDEF01');
    expect(id.steamId).toBe('76561197960287930');
    expect(seen[0]).toContain('/ISteamUserAuth/AuthenticateUserTicket/v1/?');
    expect(seen[0]).toContain('appid=480');
    expect(seen[0]).toContain('ticket=ABCDEF01');
  });

  it('maps Steam errors and transport failures to error codes', async () => {
    const steamErr = { response: { error: { errorcode: 101, errordesc: 'Invalid ticket' } } };
    expect(
      await code(new WebApiSteamVerifier('K', '1', fakeFetch(200, steamErr)).verify('ab')),
    ).toBe('STEAM_TICKET_INVALID');
    expect(await code(new WebApiSteamVerifier('K', '1', fakeFetch(500, {})).verify('ab'))).toBe(
      'STEAM_UNAVAILABLE',
    );
    expect(
      await code(new WebApiSteamVerifier('K', '1', fakeFetch(200, { x: 1 })).verify('ab')),
    ).toBe('STEAM_UNAVAILABLE');
    expect(
      await code(new WebApiSteamVerifier('K', '1', fakeFetch(200, {})).verify('not hex')),
    ).toBe('STEAM_TICKET_INVALID');
  });
});
