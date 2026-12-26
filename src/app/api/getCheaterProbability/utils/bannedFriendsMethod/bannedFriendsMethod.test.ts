/**
 * @jest-environment node
 */

const mockGetUserBans = jest.fn();

jest.mock('steamapi', () =>
  jest.fn().mockImplementation(() => ({
    getUserBans: (...args: unknown[]) => mockGetUserBans(...args),
  })),
);

jest.mock('@/lib/getSteamApiKey', () => ({
  __esModule: true,
  default: jest.fn(() => 'fake-key'),
}));

const mockWithTimeout = jest.fn((promise: Promise<unknown>) => promise);
jest.mock('@/lib/withTimeout', () => ({
  __esModule: true,
  default: (...args: unknown[]) =>
    mockWithTimeout(...(args as [Promise<unknown>])),
}));

import { closeFriendsDataIWant } from '@/@types/closeFriendsDataIWant';
import getBannedFriendsScore from './index';

const makeFriend = (
  steamID: string,
  nickname: string,
  count: number,
): closeFriendsDataIWant =>
  ({
    friend: { steamID, nickname },
    count,
  }) as unknown as closeFriendsDataIWant;

describe('getBannedFriendsScore', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns score 0 and empty details when closeFriends is empty', async () => {
    const result = await getBannedFriendsScore([]);
    expect(result).toEqual({ score: 0, bannedFriendsDetails: [] });
    expect(mockGetUserBans).not.toHaveBeenCalled();
  });

  it('wraps steam.getUserBans in withTimeout(8000) and computes finite average score', async () => {
    mockGetUserBans.mockResolvedValueOnce([
      {
        steamID: '76561198000000001',
        vacBans: 1,
        gameBans: 0,
        communityBanned: false,
        economyBan: 'none',
      },
      {
        steamID: '76561198000000002',
        vacBans: 0,
        gameBans: 0,
        communityBanned: false,
        economyBan: 'none',
      },
    ]);

    const result = await getBannedFriendsScore([
      makeFriend('76561198000000001', 'Alice', 2),
      makeFriend('76561198000000002', 'Bob', 3),
    ]);

    expect(mockWithTimeout).toHaveBeenCalledWith(
      expect.any(Promise),
      'bannedFriends:getUserBans',
      8_000,
    );
    // Alice: 3**(1*2) = 9, Bob: 3**0 = 1 -> avg = 5
    expect(result.score).toBe(5);
    expect(result.bannedFriendsDetails).toHaveLength(1);
    expect(result.bannedFriendsDetails[0].steamID).toBe('76561198000000001');
  });

  it('does not flag undefined economyBan as a banned friend', async () => {
    mockGetUserBans.mockResolvedValueOnce([
      {
        steamID: '76561198000000001',
        vacBans: 0,
        gameBans: 0,
        communityBanned: false,
        economyBan: undefined,
      },
    ]);

    const result = await getBannedFriendsScore([
      makeFriend('76561198000000001', 'Alice', 5),
    ]);

    expect(result.score).toBe(1);
    expect(result.bannedFriendsDetails).toEqual([]);
  });

  it('keeps score finite even for extreme ban counts and friend weights', async () => {
    mockGetUserBans.mockResolvedValueOnce([
      {
        steamID: '76561198000000001',
        vacBans: 20,
        gameBans: 20,
        communityBanned: true,
        economyBan: 'banned',
      },
    ]);

    const result = await getBannedFriendsScore([
      makeFriend('76561198000000001', 'Alice', 100),
    ]);

    expect(Number.isFinite(result.score)).toBe(true);
    expect(result.score).toBeGreaterThan(0);
  });

  it('falls back to score 0 and empty details when getUserBans rejects', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetUserBans.mockRejectedValueOnce(new Error('Steam down'));

    const result = await getBannedFriendsScore([
      makeFriend('76561198000000001', 'Alice', 2),
    ]);

    expect(result).toEqual({ score: 0, bannedFriendsDetails: [] });
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
