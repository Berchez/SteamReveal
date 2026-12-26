import axios from 'axios';
import fetchLegacyProfile from './fetchLegacyProfile';

jest.mock('axios');
const mockedAxiosGet = jest.mocked(axios.get);

describe('fetchLegacyProfile', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('passes timeout: 8000 and aggregates finite stats', async () => {
    mockedAxiosGet.mockResolvedValueOnce({
      data: {
        games: [
          { kills: 20, deaths: 10, scores: [13, 7], matchResult: 'win' },
          { kills: 10, deaths: 10, scores: [8, 13], matchResult: 'loss' },
        ],
        recentGameRatings: { leetify: 0.05, gamesPlayed: 2 },
      },
    });

    const stats = await fetchLegacyProfile('76561198000000001');

    expect(mockedAxiosGet).toHaveBeenCalledWith(
      'https://api.cs-prod.leetify.com/api/profile/id/76561198000000001',
      expect.objectContaining({ timeout: 8000 }),
    );
    expect(stats).toEqual({
      leetifyRating: '5',
      totalMatches: '2',
      winrate: '50',
      kd: '1.50',
      killsPerRound: '0.73',
    });
  });

  it('never leaks "NaN" into csStats when upstream numeric fields are corrupted', async () => {
    mockedAxiosGet.mockResolvedValueOnce({
      data: {
        games: [
          {
            kills: 'not-a-number',
            deaths: 'bad',
            scores: ['x', 'y'],
            matchResult: 'win',
          },
          { kills: 10, deaths: 5, scores: [13, 7], matchResult: 'loss' },
        ],
        recentGameRatings: { leetify: Number.NaN, gamesPlayed: Number.NaN },
      },
    });

    const stats = await fetchLegacyProfile('76561198000000001');

    expect(stats).not.toBeNull();
    Object.values(stats ?? {}).forEach((val) => {
      expect(val).not.toBe('NaN');
      expect(val).not.toContain('NaN');
    });
    expect(stats?.kd).toBe('2.00');
    expect(stats?.killsPerRound).toBe('0.50');
    expect(stats?.leetifyRating).toBe('');
    expect(stats?.totalMatches).toBe('2');
  });

  it('returns null when axios throws', async () => {
    mockedAxiosGet.mockRejectedValueOnce(new Error('timeout'));
    expect(await fetchLegacyProfile('76561198000000001')).toBeNull();
  });
});
