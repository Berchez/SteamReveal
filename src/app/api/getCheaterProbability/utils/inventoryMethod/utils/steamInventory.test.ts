import axios from 'axios';
import getInventory, {
  INVENTORY_TIMEOUT_MS,
  MAX_PAGES,
  MAX_RETRIES,
} from './steamInventory';

jest.mock('axios');
const mockedAxiosGet = jest.mocked(axios.get);
const mockedIsAxiosError = jest.mocked(axios.isAxiosError);

describe('getInventory', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedIsAxiosError.mockImplementation(
      (err: unknown): err is never =>
        typeof err === 'object' &&
        err !== null &&
        'isAxiosError' in err &&
        (err as { isAxiosError?: unknown }).isAxiosError === true,
    );
  });

  it('passes timeout: 8000 to axios.get and returns descriptions', async () => {
    mockedAxiosGet.mockResolvedValueOnce({
      data: {
        descriptions: [{ type: 'Covert Rifle' }],
        more_items: 0,
      },
    });

    const items = await getInventory('76561198000000001');

    expect(items).toEqual([{ type: 'Covert Rifle' }]);
    expect(mockedAxiosGet).toHaveBeenCalledWith(
      expect.stringContaining('76561198000000001'),
      expect.objectContaining({ timeout: INVENTORY_TIMEOUT_MS }),
    );
    expect(INVENTORY_TIMEOUT_MS).toBe(8000);
  });

  it('caps pagination at MAX_PAGES (5) even when more_items stays true', async () => {
    jest.useFakeTimers();
    try {
      let page = 0;
      mockedAxiosGet.mockImplementation(async () => {
        page += 1;
        return {
          data: {
            descriptions: [{ type: `Item ${page}` }],
            more_items: 1,
            last_assetid: `asset-${page}`,
          },
        };
      });

      const promise = getInventory('76561198000000001');
      for (let i = 0; i < MAX_PAGES + 2; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await jest.advanceTimersByTimeAsync(1500);
      }
      const items = await promise;

      expect(MAX_PAGES).toBe(5);
      expect(mockedAxiosGet).toHaveBeenCalledTimes(MAX_PAGES);
      expect(items).toHaveLength(MAX_PAGES);
    } finally {
      jest.useRealTimers();
    }
  });

  it('caps 429 retries at MAX_RETRIES (2)', async () => {
    jest.useFakeTimers();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const err429 = Object.assign(new Error('429'), {
        isAxiosError: true,
        response: { status: 429 },
      });
      mockedAxiosGet.mockRejectedValue(err429);

      const promise = getInventory('76561198000000001');
      // Attach rejection expectation before advancing timers so Jest doesn't flag unhandled rejection
      const assertion = expect(promise).rejects.toThrow(
        'Too many requests (429). Retry limit reached.',
      );

      for (let i = 0; i < 4; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await jest.advanceTimersByTimeAsync(10_000);
      }

      await assertion;
      expect(MAX_RETRIES).toBe(2);
      // 1 initial attempt + 2 retries = 3 calls total
      expect(mockedAxiosGet).toHaveBeenCalledTimes(MAX_RETRIES + 1);
    } finally {
      warnSpy.mockRestore();
      jest.useRealTimers();
    }
  });
});
