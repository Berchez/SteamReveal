/**
 * @jest-environment node
 */
import type http from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import { createProxyApp } from './app';
import {
  scrapeGamersClubBan,
  scrapeGamersClubNameWithStatus,
} from './utils/scrapeGamersClubName';
import {
  getGcAuthHealth,
  handleGcAuthFailure,
  recordGcAuthSuccess,
} from './utils/gcAuthAlerts';

jest.mock('./utils/scrapeGamersClubName', () => ({
  scrapeGamersClubBan: jest.fn(),
  scrapeGamersClubNameWithStatus: jest.fn(),
}));

jest.mock('./utils/gcAuthAlerts', () => ({
  handleGcAuthFailure: jest.fn().mockResolvedValue({ alerted: true }),
  recordGcAuthSuccess: jest.fn(),
  getGcAuthHealth: jest.fn(),
}));

jest.mock('../lib/opsLog', () => ({
  writeOpsLog: jest.fn(),
}));

const mockedScrapeBan = jest.mocked(scrapeGamersClubBan);
const mockedScrapeName = jest.mocked(scrapeGamersClubNameWithStatus);
const mockedHandleAuthFailure = jest.mocked(handleGcAuthFailure);
const mockedRecordAuthSuccess = jest.mocked(recordGcAuthSuccess);
const mockedGetAuthHealth = jest.mocked(getGcAuthHealth);

const STEAM_ID = '76561198977456005';

describe('proxy-local Express app', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll((done) => {
    const app = createProxyApp();
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${port}`;
      done();
    });
  });

  afterAll((done) => {
    server.close(done);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockedHandleAuthFailure.mockResolvedValue({ alerted: true });
    mockedGetAuthHealth.mockReturnValue({
      status: 'ok',
      cause: null,
      lastErrorAt: null,
      lastOkAt: '2026-12-25T21:00:00.000Z',
      consecutiveFailures: 0,
    });
  });

  it('returns 400 for an invalid steamId without calling scrapers', async () => {
    const res = await axios.get(`${baseUrl}/api/gamersclub/not-a-steam-id`, {
      validateStatus: () => true,
    });

    expect(res.status).toBe(400);
    expect(mockedScrapeName).not.toHaveBeenCalled();
    expect(mockedScrapeBan).not.toHaveBeenCalled();
  });

  it('returns HTTP 403 and fires auth failure handler on ?includeBan=true authError', async () => {
    mockedScrapeBan.mockResolvedValueOnce({
      name: null,
      banned: false,
      banReason: null,
      sessions: null,
      authError: {
        cause: 'session_expired',
        message: 'gclubsess expired',
      },
    });

    const res = await axios.get(
      `${baseUrl}/api/gamersclub/${STEAM_ID}?includeBan=true`,
      { validateStatus: () => true },
    );

    expect(res.status).toBe(403);
    expect(res.data).toEqual({
      error: 'GamersClub authentication expired',
      code: 'GC_AUTH_EXPIRED',
      cause: 'session_expired',
    });
    expect(mockedHandleAuthFailure).toHaveBeenCalledWith(
      { cause: 'session_expired', message: 'gclubsess expired' },
      STEAM_ID,
    );
    expect(mockedRecordAuthSuccess).not.toHaveBeenCalled();
  });

  it('returns HTTP 200 and records auth success on ?includeBan=true live success', async () => {
    mockedScrapeBan.mockResolvedValueOnce({
      name: 'Leandro Alexandre Mendes Borges',
      banned: true,
      banReason: 'Usuário banido pelo Gamers Club Anti-Cheat',
      sessions: 9,
      liveScraped: true,
    });

    const res = await axios.get(
      `${baseUrl}/api/gamersclub/${STEAM_ID}?includeBan=true`,
      { validateStatus: () => true },
    );

    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      steamId: STEAM_ID,
      name: 'Leandro Alexandre Mendes Borges',
      banned: true,
      sessions: 9,
    });
    expect(mockedRecordAuthSuccess).toHaveBeenCalledTimes(1);
    expect(mockedHandleAuthFailure).not.toHaveBeenCalled();
  });

  it('does NOT record auth success when ?includeBan=true fails with a non-auth error', async () => {
    mockedScrapeBan.mockResolvedValueOnce({
      name: null,
      banned: false,
      banReason: null,
      sessions: null,
    });

    const res = await axios.get(
      `${baseUrl}/api/gamersclub/${STEAM_ID}?includeBan=true`,
      { validateStatus: () => true },
    );

    expect(res.status).toBe(200);
    expect(mockedRecordAuthSuccess).not.toHaveBeenCalled();
    expect(mockedHandleAuthFailure).not.toHaveBeenCalled();
  });

  it('returns HTTP 403 and fires auth failure handler on cache-miss name lookup authError', async () => {
    mockedScrapeName.mockResolvedValueOnce({
      name: null,
      notFound: false,
      authError: {
        cause: 'cloudflare_challenge',
        message: 'cf_clearance expired',
      },
    });

    const res = await axios.get(`${baseUrl}/api/gamersclub/${STEAM_ID}`, {
      validateStatus: () => true,
    });

    expect(res.status).toBe(403);
    expect(res.data).toEqual({
      error: 'GamersClub authentication expired',
      code: 'GC_AUTH_EXPIRED',
      cause: 'cloudflare_challenge',
    });
    expect(mockedHandleAuthFailure).toHaveBeenCalledTimes(1);
    expect(mockedRecordAuthSuccess).not.toHaveBeenCalled();
  });

  it('returns HTTP 200 with stale cached name during 403 outage while still triggering auth alert', async () => {
    mockedScrapeName.mockResolvedValueOnce({
      name: 'CachedPlayer',
      notFound: false,
      authError: {
        cause: 'session_expired',
        message: 'gclubsess expired',
      },
    });

    const res = await axios.get(`${baseUrl}/api/gamersclub/${STEAM_ID}`, {
      validateStatus: () => true,
    });

    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      steamId: STEAM_ID,
      name: 'CachedPlayer',
      notFound: false,
    });
    expect(mockedHandleAuthFailure).toHaveBeenCalledWith(
      { cause: 'session_expired', message: 'gclubsess expired' },
      STEAM_ID,
    );
    expect(mockedRecordAuthSuccess).not.toHaveBeenCalled();
  });

  it('records auth success on live name scrape, but NOT on fresh cache hits', async () => {
    mockedScrapeName.mockResolvedValueOnce({
      name: 'LivePlayer',
      notFound: false,
      liveScraped: true,
    });
    const liveRes = await axios.get(`${baseUrl}/api/gamersclub/${STEAM_ID}`);
    expect(liveRes.status).toBe(200);
    expect(mockedRecordAuthSuccess).toHaveBeenCalledTimes(1);

    mockedScrapeName.mockResolvedValueOnce({
      name: 'CachedPlayer',
      notFound: false,
    });
    const cacheRes = await axios.get(`${baseUrl}/api/gamersclub/${STEAM_ID}`);
    expect(cacheRes.status).toBe(200);
    expect(mockedRecordAuthSuccess).toHaveBeenCalledTimes(1);
  });

  it('exposes auth health state on GET /health', async () => {
    mockedGetAuthHealth.mockReturnValueOnce({
      status: 'expired',
      cause: 'session_expired',
      lastErrorAt: '2026-12-25T21:00:00.000Z',
      lastOkAt: null,
      consecutiveFailures: 3,
    });

    const res = await axios.get(`${baseUrl}/health`);

    expect(res.status).toBe(200);
    expect(res.data).toEqual({
      status: 'ok',
      auth: {
        status: 'expired',
        cause: 'session_expired',
        lastErrorAt: '2026-12-25T21:00:00.000Z',
        lastOkAt: null,
        consecutiveFailures: 3,
      },
    });
  });
});
