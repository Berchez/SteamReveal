/**
 * @jest-environment node
 */

import axios from 'axios';
import logRouteError from '@/lib/logRouteError';
import GC_NAME_CACHE_SECONDS from '@/lib/gamersClubNameCache';
import { POST } from './route';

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

const ORIGINAL_PROXY_URL = process.env.LOCAL_PROXY_URL;

const makeRequest = (body: string) =>
  new Request('http://localhost/api/getGamersClubName', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });

const post = (body: unknown) => POST(makeRequest(JSON.stringify(body)));

describe('POST /api/getGamersClubName', () => {
  beforeEach(() => {
    mockedAxiosGet.mockReset();
    mockedLogRouteError.mockReset();
    process.env.LOCAL_PROXY_URL = 'http://proxy.local/';
  });

  afterAll(() => {
    if (ORIGINAL_PROXY_URL === undefined) {
      delete process.env.LOCAL_PROXY_URL;
    } else {
      process.env.LOCAL_PROXY_URL = ORIGINAL_PROXY_URL;
    }
  });

  it('pins the server-side GC Name cache to three days', () => {
    expect(GC_NAME_CACHE_SECONDS).toBe(259200);
  });

  it('rejects a missing, non-object, or non-SteamID64 body without touching the proxy', async () => {
    for (const body of [
      null,
      [],
      'not-an-object',
      123,
      {},
      { steamId: 123 },
      { steamId: 'not-a-steamid' },
      { steamId: '../admin' },
      { steamId: '7656119800000000' }, // 16 digits
      { steamId: '765611980000000012' }, // 18 digits
    ]) {
      // eslint-disable-next-line no-await-in-loop
      const response = await post(body);

      expect(response.status).toBe(400);
      // eslint-disable-next-line no-await-in-loop
      await expect(response.json()).resolves.toMatchObject({
        error: { code: 'INVALID_REQUEST' },
      });
    }
    expect(mockedAxiosGet).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON', async () => {
    const response = await POST(makeRequest('{'));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'INVALID_REQUEST' },
    });
  });

  it('returns a confirmed name and defaults allowScrape to true', async () => {
    mockedAxiosGet.mockResolvedValueOnce({
      status: 200,
      data: { name: 'aliceCS', notFound: false },
    });

    const response = await post({ steamId: '76561198000000001' });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      steamId: '76561198000000001',
      gcName: 'aliceCS',
      notFound: false,
      unavailable: false,
    });
    expect(mockedAxiosGet).toHaveBeenCalledWith(
      'http://proxy.local/api/gamersclub/76561198000000001?allowScrape=true',
      expect.objectContaining({ timeout: 15000 }),
    );
  });

  it('forwards allowScrape=false without scraping', async () => {
    mockedAxiosGet.mockResolvedValueOnce({
      status: 200,
      data: { name: null, notFound: false },
    });

    await post({ steamId: '76561198000000001', allowScrape: false });

    expect(mockedAxiosGet).toHaveBeenCalledWith(
      'http://proxy.local/api/gamersclub/76561198000000001?allowScrape=false',
      expect.objectContaining({ timeout: 15000 }),
    );
  });

  it('returns a confirmed miss (notFound=true)', async () => {
    mockedAxiosGet.mockResolvedValueOnce({
      status: 200,
      data: { name: null, notFound: true },
    });

    const response = await post({ steamId: '76561198000000001' });

    await expect(response.json()).resolves.toEqual({
      steamId: '76561198000000001',
      gcName: null,
      notFound: true,
      unavailable: false,
    });
  });

  it('returns an unconfirmed null (null, notFound=false) on a transient proxy failure', async () => {
    mockedAxiosGet.mockRejectedValueOnce(new Error('proxy down'));

    const response = await post({ steamId: '76561198000000001' });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      steamId: '76561198000000001',
      gcName: null,
      notFound: false,
      unavailable: true,
    });
    expect(mockedLogRouteError).toHaveBeenCalledWith(
      'getGamersClubName [local proxy]',
      expect.any(Error),
      { steamId: '76561198000000001' },
    );
  });

  it('flags the lookup as unavailable when the proxy answers with a non-200', async () => {
    mockedAxiosGet.mockResolvedValueOnce({
      status: 503,
      data: null,
    });

    const response = await post({ steamId: '76561198000000001' });

    await expect(response.json()).resolves.toEqual({
      steamId: '76561198000000001',
      gcName: null,
      notFound: false,
      unavailable: true,
    });
  });

  it('flags the lookup as unavailable when the proxy answers with HTTP 403 (expired GC auth)', async () => {
    mockedAxiosGet.mockRejectedValueOnce(
      Object.assign(new Error('Request failed with status code 403'), {
        isAxiosError: true,
        response: { status: 403, data: { code: 'GC_AUTH_EXPIRED' } },
      }),
    );

    const response = await post({ steamId: '76561198000000001' });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      steamId: '76561198000000001',
      gcName: null,
      notFound: false,
      unavailable: true,
    });
  });

  it('flags the lookup as unavailable when LOCAL_PROXY_URL is absent', async () => {
    delete process.env.LOCAL_PROXY_URL;

    const response = await post({ steamId: '76561198000000001' });

    await expect(response.json()).resolves.toEqual({
      steamId: '76561198000000001',
      gcName: null,
      notFound: false,
      unavailable: true,
    });
    expect(mockedAxiosGet).not.toHaveBeenCalled();
  });
});

describe('POST /api/getGamersClubName — rate limiting', () => {
  it('returns 429 once the configured max requests/window is exceeded', async () => {
    jest.resetModules();
    jest.doMock('../../../lib/rateLimit', () =>
      jest.requireActual('../../../lib/rateLimit'),
    );
    jest.doMock('axios', () => ({
      __esModule: true,
      default: {
        get: jest.fn().mockResolvedValue({
          status: 200,
          data: { name: 'aliceCS', notFound: false },
        }),
      },
    }));

    const { POST: RealPOST } = require('./route') as typeof import('./route');

    const req = () =>
      new Request('http://localhost/api/getGamersClubName', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-real-ip': '203.0.113.77',
        },
        body: JSON.stringify({ steamId: '76561198000000001' }),
      });

    let lastRes: Response | undefined;
    for (let i = 0; i < 61; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      lastRes = await RealPOST(req());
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
