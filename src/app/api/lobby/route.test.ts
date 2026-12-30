/**
 * @jest-environment node
 */

const mockGetVerifiedCheaterVerdictsBatch = jest.fn();
const mockGetLobbyEnrichmentBatch = jest.fn();
const mockGetSteamApiKey = jest.fn();

jest.mock('@/lib/analytics/db', () => ({
  getVerifiedCheaterVerdictsBatch: (...args: unknown[]) =>
    mockGetVerifiedCheaterVerdictsBatch(...args),
  getLobbyEnrichmentBatch: (...args: unknown[]) =>
    mockGetLobbyEnrichmentBatch(...args),
}));

jest.mock('@/lib/getSteamApiKey', () => ({
  __esModule: true,
  default: () => mockGetSteamApiKey(),
}));

jest.mock('@/lib/rateLimit', () => ({
  createRateLimiter: () => ({ isRateLimited: () => false }),
  getRequestIp: () => 'test-ip',
}));

import { POST } from './route';

const ID_CLEAN = '76561198000000001';
const ID_BANNED = '76561198000000002';
const ID_VANITY = '76561198000000003';

const makeReq = (body: unknown) =>
  new Request('http://localhost:3000/api/lobby', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('POST /api/lobby', () => {
  const origFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetSteamApiKey.mockReturnValue('fake-key');
    mockGetVerifiedCheaterVerdictsBatch.mockResolvedValue(new Map());
    mockGetLobbyEnrichmentBatch.mockResolvedValue(new Map());
  });

  afterAll(() => {
    global.fetch = origFetch;
  });

  it('returns 400 when input has no valid Steam players', async () => {
    const res = await POST(makeReq({ input: 'nothing valid here' }));
    expect(res.status).toBe(400);
  });

  it('batches summaries, bans, and verified verdicts in single calls and sorts bans first', async () => {
    global.fetch = jest.fn(async (url: RequestInfo | URL) => {
      const s = String(url);
      if (s.includes('ResolveVanityURL')) {
        if (s.includes('vanityurl=known')) {
          return {
            ok: true,
            json: async () => ({ response: { success: 1, steamid: ID_VANITY } }),
          } as Response;
        }
        return {
          ok: true,
          json: async () => ({ response: { success: 42 } }),
        } as Response;
      }
      if (s.includes('GetPlayerSummaries')) {
        return {
          ok: true,
          json: async () => ({
            response: {
              players: [
                {
                  steamid: ID_CLEAN,
                  personaname: 'CleanGuy',
                  realname: 'Magrinho Real',
                  avatarmedium: 'https://avatars.steamstatic.com/1.jpg',
                  communityvisibilitystate: 3,
                  loccountrycode: 'BR',
                  locstatecode: '15',
                  loccityid: 7341,
                  timecreated: 1500000000,
                },
                {
                  steamid: ID_BANNED,
                  personaname: 'CheaterGuy',
                  avatarmedium: 'https://avatars.steamstatic.com/2.jpg',
                  communityvisibilitystate: 1,
                },
                {
                  steamid: ID_VANITY,
                  personaname: 'VanityGuy',
                  avatarmedium: 'https://avatars.steamstatic.com/3.jpg',
                  communityvisibilitystate: 3,
                  timecreated: Math.floor(Date.now() / 1000) - 86_400 * 60,
                },
              ],
            },
          }),
        } as Response;
      }
      if (s.includes('GetPlayerBans')) {
        return {
          ok: true,
          json: async () => ({
            players: [
              {
                SteamId: ID_CLEAN,
                VACBanned: false,
                NumberOfVACBans: 0,
                NumberOfGameBans: 0,
                DaysSinceLastBan: 0,
                EconomyBan: 'none',
              },
              {
                SteamId: ID_BANNED,
                VACBanned: true,
                NumberOfVACBans: 1,
                NumberOfGameBans: 1,
                DaysSinceLastBan: 45,
                EconomyBan: 'none',
              },
              {
                SteamId: ID_VANITY,
                VACBanned: false,
                NumberOfVACBans: 0,
                NumberOfGameBans: 0,
                DaysSinceLastBan: 0,
                EconomyBan: 'none',
              },
            ],
          }),
        } as Response;
      }
      throw new Error(`Unexpected URL: ${s}`);
    }) as typeof fetch;

    mockGetVerifiedCheaterVerdictsBatch.mockResolvedValue(
      new Map([
        [
          ID_VANITY,
          {
            score: 0.72,
            outcome: 'highlySuspect',
            computedAt: '2026-12-26T00:00:00.000Z',
          },
        ],
      ]),
    );
    mockGetLobbyEnrichmentBatch.mockResolvedValue(
      new Map([
        [
          ID_VANITY,
          {
            gcName: 'Vanity GC Name',
            topCity: {
              cityName: 'São Paulo',
              stateName: 'São Paulo',
              countryName: 'Brazil',
              countryCode: 'BR',
              probability: 74.5,
            },
          },
        ],
      ]),
    );

    const res = await POST(
      makeReq({
        input: `${ID_CLEAN}\n${ID_BANNED}\nhttps://steamcommunity.com/id/known\nhttps://steamcommunity.com/id/missing`,
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.unresolved).toEqual(['missing']);
    expect(body.truncatedCount).toBe(0);
    expect(body.players.map((p: { steamId: string }) => p.steamId)).toEqual([
      ID_BANNED,
      ID_VANITY,
      ID_CLEAN,
    ]);
    expect(body.players[0]).toMatchObject({
      steamId: ID_BANNED,
      vacBanned: true,
      gameBans: 1,
      daysSinceLastBan: 45,
      isPublic: false,
    });
    expect(body.players[1]).toMatchObject({
      steamId: ID_VANITY,
      verdict: { outcome: 'highlySuspect' },
      gcName: 'Vanity GC Name',
      realName: null,
      topCity: {
        cityName: 'São Paulo',
        countryCode: 'BR',
        probability: 74.5,
      },
    });
    expect(body.players[2]).toMatchObject({
      steamId: ID_CLEAN,
      gcName: null,
      realName: 'Magrinho Real',
      topCity: {
        cityName: 'Belo Horizonte',
        stateName: 'Minas Gerais',
        countryCode: 'BR',
        probability: 100,
      },
    });
    // Exactly 1 summary call + 1 bans call for the entire lobby.
    const calls = (global.fetch as jest.Mock).mock.calls.map((c) => String(c[0]));
    expect(calls.filter((u) => u.includes('GetPlayerSummaries'))).toHaveLength(1);
    expect(calls.filter((u) => u.includes('GetPlayerBans'))).toHaveLength(1);
  });

  it('returns 400 VALVE_STATUS_NO_IDS when Official Valve CS2 status dump is pasted', async () => {
    const res = await POST(
      makeReq({
        input:
          "[Client] ---------players--------\n[Client] 65280 03:14 8 0 active 786432 'Berchez'\n[Client] Official Valve Server",
      }),
    );
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error?.code).toBe('VALVE_STATUS_NO_IDS');
  });

  it('resolves all players from a FACEIT match room URL with team names and FACEIT levels', async () => {
    const origFaceit = process.env.FACEIT_API_KEY;
    process.env.FACEIT_API_KEY = 'fake-faceit-key';
    try {
      global.fetch = jest.fn(async (url: RequestInfo | URL) => {
        const s = String(url);
        if (s.includes('open.faceit.com/data/v4/matches/1-test-match')) {
          return {
            ok: true,
            json: async () => ({
              teams: {
                faction1: {
                  name: 'team_Alpha',
                  roster: [
                    { game_player_id: ID_CLEAN, game_skill_level: 10 },
                  ],
                },
                faction2: {
                  name: 'team_Bravo',
                  roster: [
                    { game_player_id: ID_BANNED, game_skill_level: 7 },
                  ],
                },
              },
            }),
          } as Response;
        }
        if (s.includes('GetPlayerSummaries')) {
          return {
            ok: true,
            json: async () => ({
              response: {
                players: [
                  {
                    steamid: ID_CLEAN,
                    personaname: 'CleanGuy',
                    avatarmedium: 'https://avatars.steamstatic.com/1.jpg',
                    communityvisibilitystate: 3,
                  },
                  {
                    steamid: ID_BANNED,
                    personaname: 'CheaterGuy',
                    avatarmedium: 'https://avatars.steamstatic.com/2.jpg',
                    communityvisibilitystate: 3,
                  },
                ],
              },
            }),
          } as Response;
        }
        if (s.includes('GetPlayerBans')) {
          return {
            ok: true,
            json: async () => ({
              players: [
                { SteamId: ID_CLEAN, VACBanned: false, NumberOfVACBans: 0, NumberOfGameBans: 0, DaysSinceLastBan: 0 },
                { SteamId: ID_BANNED, VACBanned: true, NumberOfVACBans: 1, NumberOfGameBans: 0, DaysSinceLastBan: 12 },
              ],
            }),
          } as Response;
        }
        throw new Error(`Unexpected URL: ${s}`);
      }) as typeof fetch;

      const res = await POST(
        makeReq({
          input: 'https://www.faceit.com/pt/cs2/room/1-test-match',
        }),
      );
      const body = await res.json();
      expect(res.status).toBe(200);
      expect(body.players).toHaveLength(2);
      expect(body.players[0]).toMatchObject({
        steamId: ID_BANNED,
        faceitLevel: 7,
        teamName: 'team_Bravo',
      });
      expect(body.players[1]).toMatchObject({
        steamId: ID_CLEAN,
        faceitLevel: 10,
        teamName: 'team_Alpha',
      });
    } finally {
      if (origFaceit === undefined) delete process.env.FACEIT_API_KEY;
      else process.env.FACEIT_API_KEY = origFaceit;
    }
  });
});
