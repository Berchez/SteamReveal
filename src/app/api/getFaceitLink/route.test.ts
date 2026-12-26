/**
 * @jest-environment node
 */

import axios from 'axios';
import logRouteError from '@/lib/logRouteError';

export {};

jest.mock('axios');
jest.mock('@/lib/logRouteError', () => jest.fn());
jest.mock('../../../lib/rateLimit', () => ({
  createRateLimiter: jest
    .fn()
    .mockReturnValue({ isRateLimited: jest.fn(() => false) }),
  getRequestIp: jest.fn(() => 'test-ip'),
}));

const mockedAxiosGet = jest.mocked(axios.get);
const mockedLogRouteError = jest.mocked(logRouteError);

const { GET } = require('./route') as typeof import('./route');

const VALID_STEAM64 = '76561198146931523'; // 17 digits
const ORIGINAL_FACEIT_KEY = process.env.FACEIT_API_KEY;

const makeRequest = (steamID?: string | null): Request => {
  const url = new URL('http://localhost/api/getFaceitLink');
  if (steamID !== undefined && steamID !== null) {
    url.searchParams.set('steamID', steamID);
  }
  return new Request(url, { method: 'GET' });
};

describe('GET /api/getFaceitLink', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.FACEIT_API_KEY = 'test-faceit-key';
  });

  afterAll(() => {
    if (ORIGINAL_FACEIT_KEY === undefined) {
      delete process.env.FACEIT_API_KEY;
    } else {
      process.env.FACEIT_API_KEY = ORIGINAL_FACEIT_KEY;
    }
  });

  it('returns 400 if steamID query param is missing', async () => {
    const res = await GET(makeRequest());
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.code).toBe('INVALID_REQUEST');
    expect(mockedAxiosGet).not.toHaveBeenCalled();
  });

  it.each([
    'not-a-steamid',
    '123', // too short
    '765611981469315231', // too long (18 digits)
    '7656119814693152a', // non-digit char
  ])(
    'returns 400 if steamID (%s) does not match the Steam64 format',
    async (bad) => {
      const res = await GET(makeRequest(bad));
      expect(res.status).toBe(400);
      expect(mockedAxiosGet).not.toHaveBeenCalled();
    },
  );

  it('returns 503 UPSTREAM_ERROR when FACEIT_API_KEY is missing without calling axios', async () => {
    delete process.env.FACEIT_API_KEY;

    const res = await GET(makeRequest(VALID_STEAM64));
    const data = await res.json();

    expect(res.status).toBe(503);
    expect(data.error.code).toBe('UPSTREAM_ERROR');
    expect(mockedAxiosGet).not.toHaveBeenCalled();
    expect(mockedLogRouteError).toHaveBeenCalledWith(
      'getFaceitLink',
      expect.any(Error),
    );
  });

  it('returns 404 NOT_FOUND without calling logRouteError when FACEIT has no profile', async () => {
    mockedAxiosGet.mockResolvedValueOnce({ status: 404, data: {} } as any);

    const res = await GET(makeRequest(VALID_STEAM64));
    const data = await res.json();

    expect(res.status).toBe(404);
    expect(data.error.code).toBe('NOT_FOUND');
    expect(mockedLogRouteError).not.toHaveBeenCalled();
  });

  it('returns 502 UPSTREAM_ERROR and logs via logRouteError when FACEIT returns >= 400 (non-404)', async () => {
    mockedAxiosGet.mockResolvedValueOnce({ status: 500, data: {} } as any);

    const res = await GET(makeRequest(VALID_STEAM64));
    const data = await res.json();

    expect(res.status).toBe(502);
    expect(data.error.code).toBe('UPSTREAM_ERROR');
    expect(mockedLogRouteError).toHaveBeenCalledWith(
      'getFaceitLink',
      expect.any(Error),
      expect.objectContaining({ steamID: VALID_STEAM64, status: 500 }),
    );
  });

  it('reads FACEIT_API_KEY lazily and returns 200 with faceitLink and nickname on success', async () => {
    process.env.FACEIT_API_KEY = 'rotated-key-456';
    mockedAxiosGet.mockResolvedValueOnce({
      status: 200,
      data: {
        faceit_url: 'https://www.faceit.com/{lang}/players/someplayer',
        nickname: 'someplayer',
      },
    } as any);

    const res = await GET(makeRequest(VALID_STEAM64));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toEqual({
      faceitLink: 'https://www.faceit.com/en/players/someplayer',
      nickname: 'someplayer',
    });
    expect(mockedAxiosGet).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: { Authorization: 'Bearer rotated-key-456' },
      }),
    );
  });

  it('URL-encodes the steamID when building the FACEIT request URL', async () => {
    mockedAxiosGet.mockResolvedValueOnce({
      status: 200,
      data: { faceit_url: 'x/{lang}/y', nickname: 'n' },
    } as any);

    await GET(makeRequest(VALID_STEAM64));

    expect(mockedAxiosGet).toHaveBeenCalledWith(
      expect.stringContaining(encodeURIComponent(VALID_STEAM64)),
      expect.anything(),
    );
  });

  it('returns 500 INTERNAL_ERROR when the axios call itself throws', async () => {
    mockedAxiosGet.mockRejectedValueOnce(new Error('network down'));

    const res = await GET(makeRequest(VALID_STEAM64));
    const data = await res.json();

    expect(res.status).toBe(500);
    expect(data.error.code).toBe('INTERNAL_ERROR');
  });
});

describe('GET /api/getFaceitLink — rate limiting', () => {
  const originalKey = process.env.FACEIT_API_KEY;

  afterAll(() => {
    if (originalKey === undefined) {
      delete process.env.FACEIT_API_KEY;
    } else {
      process.env.FACEIT_API_KEY = originalKey;
    }
  });

  it('returns 429 once the configured max requests/window is exceeded', async () => {
    jest.resetModules();
    process.env.FACEIT_API_KEY = 'test-faceit-key';
    jest.doMock('../../../lib/rateLimit', () =>
      jest.requireActual('../../../lib/rateLimit'),
    );
    jest.doMock('axios', () => ({
      __esModule: true,
      default: {
        get: jest.fn().mockResolvedValue({
          status: 200,
          data: { faceit_url: 'x/{lang}/y', nickname: 'n' },
        }),
      },
    }));

    const { GET: RealGET } = require('./route') as typeof import('./route');

    const req = () =>
      new Request(
        `http://localhost/api/getFaceitLink?steamID=${VALID_STEAM64}`,
        {
          method: 'GET',
          headers: { 'x-real-ip': '203.0.113.88' },
        },
      );

    let lastRes: Response | undefined;
    for (let i = 0; i < 61; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      lastRes = await RealGET(req());
    }

    expect(lastRes?.status).toBe(429);
    const data = await lastRes?.json();
    expect(data.error.code).toBe('RATE_LIMITED');

    jest.dontMock('axios');
    jest.doMock('../../../lib/rateLimit', () => ({
      createRateLimiter: () => ({ isRateLimited: () => false }),
      getRequestIp: () => 'test-ip',
    }));
  });
});
