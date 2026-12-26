import {
  extractFaceitMatchId,
  extractSteamUrlsFromHtml,
  isOfficialValveStatusWithoutIds,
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

describe('isOfficialValveStatusWithoutIds', () => {
  it('detects real CS2 Official Valve Server status output that hides SteamIDs', () => {
    const valveStatus = `
[Client] steamid  : [A:1:465513474:53229] (90300609827122178)
[Client] ---------players--------
[Client]   id     time ping loss      state   rate name
[Client] 65280    03:14    8    0     active 786432 'Berchez'
[Client] 65281    03:16   10    0     active 786432 'Kamada'
[Client] Official Valve Server
[Client] #end
    `;
    expect(parseLobbyInput(valveStatus).targets).toEqual([]);
    expect(isOfficialValveStatusWithoutIds(valveStatus)).toBe(true);
  });

  it('returns false for regular text or status dumps that do contain SteamIDs', () => {
    expect(isOfficialValveStatusWithoutIds('hello world')).toBe(false);
    expect(
      isOfficialValveStatusWithoutIds(
        '# 2 1 "Alpha" [U:1:22202] 10:21 42 0 active',
      ),
    ).toBe(false);
  });
});

describe('extractFaceitMatchId', () => {
  it('extracts match IDs from localized and plain FACEIT CS2/CSGO room URLs', () => {
    expect(
      extractFaceitMatchId(
        'https://www.faceit.com/pt/cs2/room/1-2345abcd-ef67-8901-abcd-ef0123456789/scoreboard',
      ),
    ).toBe('1-2345abcd-ef67-8901-abcd-ef0123456789');
    expect(
      extractFaceitMatchId(
        'https://faceit.com/en/csgo/room/1-aaaa1111-2222-3333-4444-555566667777',
      ),
    ).toBe('1-aaaa1111-2222-3333-4444-555566667777');
    expect(extractFaceitMatchId('https://steamcommunity.com/id/test')).toBeNull();
  });
});

describe('extractSteamUrlsFromHtml', () => {
  it('prioritizes Steam coplay player cards and skips the navbar self-profile link', () => {
    const coplayHtml = `
      <div id="global_header">
        <a href="https://steamcommunity.com/id/myownaccount/">My Profile</a>
        <a href="https://steamcommunity.com/id/myownaccount/friends">Friends</a>
      </div>
      <div class="coplayGroup">
        <div class="friend_block_v2">
          <a class="selectable_overlay" href="https://steamcommunity.com/profiles/76561198000000001"></a>
        </div>
        <div class="friend_block_v2">
          <a class="selectable_overlay" href="https://steamcommunity.com/id/KamadaCS"></a>
        </div>
      </div>
    `;
    expect(extractSteamUrlsFromHtml(coplayHtml)).toEqual([
      'https://steamcommunity.com/profiles/76561198000000001',
      'https://steamcommunity.com/id/KamadaCS',
    ]);
  });

  it('falls back to bare Steam profile links in generic HTML and ignores subpaths like /friends or /my', () => {
    const genericHtml = `
      <a href="https://steamcommunity.com/my/friends/coplay">Recent</a>
      <a href="https://steamcommunity.com/profiles/76561198000000001/inventory">Inv</a>
      <a href="https://steamcommunity.com/profiles/76561198000000002/">Player 2</a>
      <a href="https://steamcommunity.com/id/PlayerThree">Player 3</a>
      <a href="https://steamcommunity.com/id/playerthree/">Duplicate</a>
    `;
    expect(extractSteamUrlsFromHtml(genericHtml)).toEqual([
      'https://steamcommunity.com/profiles/76561198000000002',
      'https://steamcommunity.com/id/PlayerThree',
    ]);
  });
});
