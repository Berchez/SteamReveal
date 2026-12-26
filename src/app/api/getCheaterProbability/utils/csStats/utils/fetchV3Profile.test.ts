import axios from 'axios';
import fetchV3Profile from './fetchV3Profile';

jest.mock('axios');
const mockedAxiosGet = jest.mocked(axios.get);

describe('fetchV3Profile', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('passes timeout: 8000 and normalizes v3 profile fields', async () => {
    mockedAxiosGet.mockResolvedValueOnce({
      data: {
        ranks: { leetify: 2.5 },
        stats: {
          accuracy_head: 24,
          accuracy_enemy_spotted: 35,
          spray_accuracy: 40,
          reaction_time_ms: 512.4,
        },
        winrate: 0.54,
        total_matches: 120,
      },
    });

    const stats = await fetchV3Profile('76561198000000001');

    expect(mockedAxiosGet).toHaveBeenCalledWith(
      'https://api-public.cs-prod.leetify.com/v3/profile',
      expect.objectContaining({
        params: { steam64_id: '76561198000000001' },
        timeout: 8000,
      }),
    );
    expect(stats).toEqual({
      leetifyRating: '2.5',
      headAccuracy: '24',
      spottedAccuracy: '35',
      sprayAccuracy: '40',
      timeToDamage: '512',
      winrate: '54',
      totalMatches: '120',
    });
  });

  it('returns null when axios rejects', async () => {
    mockedAxiosGet.mockRejectedValueOnce(new Error('timeout'));
    expect(await fetchV3Profile('76561198000000001')).toBeNull();
  });
});
