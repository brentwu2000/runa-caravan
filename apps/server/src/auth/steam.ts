// Steam session ticket verification (GDD 15.1). Interface + Web API implementation; the
// real wiring (GodotSteam ticket on the client, publisher key in env) is ROADMAP M12.
// Endpoint: ISteamUserAuth/AuthenticateUserTicket/v1 (publisher key -> partner.steam-api.com).
import { z } from 'zod';
import { AppError } from '../errors.js';

export interface SteamIdentity {
  steamId: string;
  ownerSteamId: string;
  vacBanned: boolean;
  publisherBanned: boolean;
}

export interface SteamTicketVerifier {
  /** Throws AppError 401 STEAM_TICKET_INVALID / 502 STEAM_UNAVAILABLE. */
  verify(ticketHex: string): Promise<SteamIdentity>;
}

const SteamResponse = z.object({
  response: z.union([
    z.object({
      params: z.object({
        result: z.string(),
        steamid: z.string().regex(/^\d{17}$/),
        ownersteamid: z.string().regex(/^\d{17}$/),
        vacbanned: z.boolean(),
        publisherbanned: z.boolean(),
      }),
    }),
    z.object({ error: z.object({ errorcode: z.number(), errordesc: z.string() }) }),
  ]),
});

export type FetchLike = (
  url: string,
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class WebApiSteamVerifier implements SteamTicketVerifier {
  constructor(
    private readonly apiKey: string,
    private readonly appId: string,
    private readonly fetchFn: FetchLike = (url) => fetch(url),
    private readonly baseUrl = 'https://partner.steam-api.com',
  ) {}

  async verify(ticketHex: string): Promise<SteamIdentity> {
    if (!/^[0-9a-fA-F]{2,4096}$/.test(ticketHex)) {
      throw new AppError(401, 'STEAM_TICKET_INVALID', 'malformed ticket');
    }
    const q = new URLSearchParams({ key: this.apiKey, appid: this.appId, ticket: ticketHex });
    let body: unknown;
    try {
      const res = await this.fetchFn(
        `${this.baseUrl}/ISteamUserAuth/AuthenticateUserTicket/v1/?${q}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      body = await res.json();
    } catch {
      throw new AppError(502, 'STEAM_UNAVAILABLE', 'steam verification failed');
    }
    const parsed = SteamResponse.safeParse(body);
    if (!parsed.success) throw new AppError(502, 'STEAM_UNAVAILABLE', 'unexpected steam response');
    const r = parsed.data.response;
    if ('error' in r || r.params.result !== 'OK') {
      throw new AppError(401, 'STEAM_TICKET_INVALID', 'steam rejected the ticket');
    }
    return {
      steamId: r.params.steamid,
      ownerSteamId: r.params.ownersteamid,
      vacBanned: r.params.vacbanned,
      publisherBanned: r.params.publisherbanned,
    };
  }
}
