import {
  MAX_LOBBY_PLAYERS,
  parseLobbyInput,
  steamId2To64,
  steamId3To64,
} from './parseLobbyInput';

describe('SteamID conversions', () => {
  it('converts SteamID2 (STEAM_0:X:Y / STEAM_1:X:Y) to SteamID64', () => {
    expect(steamId2To64('STEAM_0:1:528228')).toBe('76561197961322185');
    expect(steamId2To64('STEAM_1:0:11101')).toBe('76561197960287930');
    expect(steamId2To64('INVALID')).toBeNull();
  });

  it('converts SteamID3 ([U:1:Z]) to SteamID64', () => {
    expect(steamId3To64('[U:1:22202]')).toBe('76561197960287930');
    expect(steamId3To64('[U:1:1056457]')).toBe('76561197961322185');
    expect(steamId3To64('[U:0:22202]')).toBeNull();
  });
});

describe('parseLobbyInput', () => {
  it('parses CS2 console status output containing SteamID3, SteamID2, and SteamID64', () => {
    const statusText = `
# userid name uniqueid connected ping loss state rate
# 2 1 "Alpha" [U:1:22202] 10:21 42 0 active 786432
# 3 2 "Beta" STEAM_1:1:528228 08:11 33 0 active 786432
# 4 3 "Gamma" 76561198000000001 05:00 18 0 active 786432
    `;

    expect(parseLobbyInput(statusText)).toEqual({
      targets: [
        { type: 'steamId64', value: '76561197960287930' },
        { type: 'steamId64', value: '76561197961322185' },
        { type: 'steamId64', value: '76561198000000001' },
      ],
      truncatedCount: 0,
    });
  });

  it('parses profile URLs, vanity URLs, and deduplicates mixed formats', () => {
    const input = `
      https://steamcommunity.com/profiles/76561198000000001/
      76561198000000001
      https://steamcommunity.com/id/S1mple/
      https://steamcommunity.com/id/s1mple
      https://steamcommunity.com/id/zywoo?tab=games
    `;

    expect(parseLobbyInput(input)).toEqual({
      targets: [
        { type: 'steamId64', value: '76561198000000001' },
        { type: 'vanity', value: 'S1mple' },
        { type: 'vanity', value: 'zywoo' },
      ],
      truncatedCount: 0,
    });
  });

  it('ignores out-of-span 17-digit numbers and caps at MAX_LOBBY_PLAYERS', () => {
    const ids = Array.from(
      { length: MAX_LOBBY_PLAYERS + 3 },
      (_, i) => `765611980000000${String(i).padStart(2, '0')}`,
    );
    const input = ['11111111111111111', ...ids].join('\n');

    const result = parseLobbyInput(input);
    expect(result.targets).toHaveLength(MAX_LOBBY_PLAYERS);
    expect(result.truncatedCount).toBe(3);
  });

  it('returns empty list for blank or junk input', () => {
    expect(parseLobbyInput('   \n  no ids here  ')).toEqual({
      targets: [],
      truncatedCount: 0,
    });
  });
});
