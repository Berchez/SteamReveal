import resolveOgPlayerIdentity from './resolveOgPlayerIdentity';

const mockGetSteamIdentity = jest.fn();
const mockGetPlayerProfile = jest.fn();

jest.mock('@/lib/getSteamIdentity', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockGetSteamIdentity(...args),
}));

jest.mock('@/lib/getPlayerProfile', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockGetPlayerProfile(...args),
}));

const STEAM_ID = '76561198000000001';

describe('resolveOgPlayerIdentity', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses lightweight getSteamIdentity for SteamID64 and never calls getPlayerProfile', async () => {
    mockGetSteamIdentity.mockResolvedValue({
      nickname: 'FalleN',
      avatarUrl: 'https://avatars.steamstatic.com/med.jpg',
      avatarFullUrl: 'https://avatars.steamstatic.com/full.jpg',
    });

    const result = await resolveOgPlayerIdentity(STEAM_ID);

    expect(mockGetSteamIdentity).toHaveBeenCalledWith(STEAM_ID);
    expect(mockGetPlayerProfile).not.toHaveBeenCalled();
    expect(result).toEqual({
      steamId: STEAM_ID,
      nickname: 'FalleN',
      avatarUrl: 'https://avatars.steamstatic.com/full.jpg',
    });
  });

  it('falls back to avatarUrl when avatarFullUrl is absent', async () => {
    mockGetSteamIdentity.mockResolvedValue({
      nickname: 'Player',
      avatarUrl: 'https://avatars.steamstatic.com/med.jpg',
    });

    await expect(resolveOgPlayerIdentity(STEAM_ID)).resolves.toEqual({
      steamId: STEAM_ID,
      nickname: 'Player',
      avatarUrl: 'https://avatars.steamstatic.com/med.jpg',
    });
  });

  it('resolves non-17-digit vanity slugs via getPlayerProfile', async () => {
    mockGetPlayerProfile.mockResolvedValue({
      steamID: STEAM_ID,
      nickname: 's1mple',
      avatar: { large: 'https://avatars.steamstatic.com/large.jpg' },
    });

    const result = await resolveOgPlayerIdentity('s1mple');

    expect(mockGetSteamIdentity).not.toHaveBeenCalled();
    expect(mockGetPlayerProfile).toHaveBeenCalledWith('s1mple');
    expect(result).toEqual({
      steamId: STEAM_ID,
      nickname: 's1mple',
      avatarUrl: 'https://avatars.steamstatic.com/large.jpg',
    });
  });

  it('returns null when lookup returns empty or throws', async () => {
    mockGetSteamIdentity.mockResolvedValueOnce(null);
    await expect(resolveOgPlayerIdentity(STEAM_ID)).resolves.toBeNull();

    mockGetSteamIdentity.mockRejectedValueOnce(new Error('boom'));
    await expect(resolveOgPlayerIdentity(STEAM_ID)).resolves.toBeNull();

    mockGetPlayerProfile.mockResolvedValueOnce(undefined);
    await expect(resolveOgPlayerIdentity('missing-vanity')).resolves.toBeNull();

    mockGetPlayerProfile.mockRejectedValueOnce(new Error('boom'));
    await expect(resolveOgPlayerIdentity('bad-vanity')).resolves.toBeNull();
  });
});
