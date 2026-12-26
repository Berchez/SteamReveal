/**
 * @jest-environment node
 *
 * Forced to the 'node' environment (instead of the project-wide 'jsdom'
 * default used for React component tests) because jest-environment-jsdom
 * sets customExportConditions to ['browser'] by default. That makes Jest
 * resolve cheerio's ESM "browser" build (which Jest can't parse without
 * an ESM transform) instead of its CommonJS "node" build, the moment
 * anything in this file's import chain pulls in cheerio (scrapeGamersClubName.ts
 * does, via cheerio itself). This file doesn't touch the DOM, so 'node' is
 * also the more accurate environment for it regardless.
 */
import axios from 'axios';
import scrapeGamersClubName, {
  scrapeGamersClubBan,
  scrapeGamersClubNameWithStatus,
  DEFAULT_GAMERSCLUB_USER_AGENT,
} from './scrapeGamersClubName';
import { resetRateLimiter, setMinDelay, setMaxDelay } from './rateLimit';
import {
  getCachedGcName,
  isGcNameEntryStale,
  setCachedGcName,
} from './gcNameCache';

jest.mock('axios');
jest.mock('./getErrorMessage', () => ({
  __esModule: true,
  default: (err: unknown) => (err instanceof Error ? err.message : String(err)),
}));

// gcNameCache is mocked here so this file tests scrapeGamersClubName's own
// decision logic (when it reads/writes the cache, and with what) in
// isolation. Without this mock, tests would share the real in-memory Map
// across `it` blocks (it's module-level state) and one test's cache write
// would silently short-circuit a later test's axios expectations. The
// real cache behavior (TTL, malformed-entry handling, persistence) is
// covered in gcNameCache.test.ts.
jest.mock('./gcNameCache', () => ({
  __esModule: true,
  getCachedGcName: jest.fn(),
  setCachedGcName: jest.fn(),
  isGcNameEntryStale: jest.fn(() => false),
}));

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedGetCachedGcName = getCachedGcName as jest.MockedFunction<
  typeof getCachedGcName
>;
const mockedSetCachedGcName = setCachedGcName as jest.MockedFunction<
  typeof setCachedGcName
>;
const mockedIsGcNameEntryStale = isGcNameEntryStale as jest.MockedFunction<
  typeof isGcNameEntryStale
>;

jest.setTimeout(10000);

const STEAM_ID = '76561198000000000';
const ORIGINAL_COOKIE_ENV = process.env.GAMERSCLUB_SESSION_COOKIE;
const ORIGINAL_CLEARANCE_ENV = process.env.GAMERSCLUB_CF_CLEARANCE;
const ORIGINAL_UA_ENV = process.env.GAMERSCLUB_USER_AGENT;

const makeAxiosError = (
  status: number,
  headers: Record<string, string> = {},
) => ({
  isAxiosError: true,
  response: { status, headers },
});

describe('scrapeGamersClubName', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    // Keep the real rate limiter, but fast, so these tests exercise the
    // actual integration (applyRateLimit/reportThrottled/reportSuccess
    // really being called through withRetry) without slowing the suite
    // down. The adaptive-delay math itself is covered in rateLimit.test.ts.
    resetRateLimiter();
    setMinDelay(5);
    setMaxDelay(50);

    process.env.GAMERSCLUB_SESSION_COOKIE = 'fake-session-value';
    process.env.GAMERSCLUB_CF_CLEARANCE = 'fake-clearance-value';
    delete process.env.GAMERSCLUB_USER_AGENT;

    // Default every test to a cache miss unless it explicitly says
    // otherwise — otherwise a stray `undefined` return would be treated
    // as falsy/miss anyway, but being explicit keeps intent clear.
    mockedGetCachedGcName.mockReturnValue(null);
    // Entries are fresh unless a test says otherwise.
    mockedIsGcNameEntryStale.mockReturnValue(false);

    // jest.mock('axios') replaces axios.isAxiosError with a plain jest.fn()
    // (it's normally a type guard provided by the real library), so it
    // needs a real implementation for our mocked "axios errors" to be
    // recognized as such by isRetryableAxiosError / isRateLimitError.
    (mockedAxios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (err: unknown) => !!(err as { isAxiosError?: boolean })?.isAxiosError,
    );
  });

  afterAll(() => {
    process.env.GAMERSCLUB_SESSION_COOKIE = ORIGINAL_COOKIE_ENV;
    // Restore (not assign-"undefined"): env values are strings, so a plain
    // assignment of an undefined original would leave a truthy "undefined".
    if (ORIGINAL_CLEARANCE_ENV === undefined) {
      delete process.env.GAMERSCLUB_CF_CLEARANCE;
    } else {
      process.env.GAMERSCLUB_CF_CLEARANCE = ORIGINAL_CLEARANCE_ENV;
    }
    if (ORIGINAL_UA_ENV === undefined) {
      delete process.env.GAMERSCLUB_USER_AGENT;
    } else {
      process.env.GAMERSCLUB_USER_AGENT = ORIGINAL_UA_ENV;
    }
  });

  describe('cache hits', () => {
    it('returns a cached name without calling axios at all', async () => {
      mockedGetCachedGcName.mockReturnValue({
        name: 'Cached Player',
        cachedAt: Date.now(),
      });

      const name = await scrapeGamersClubName(STEAM_ID);

      expect(name).toBe('Cached Player');
      expect(mockedAxios.get).not.toHaveBeenCalled();
      expect(mockedSetCachedGcName).not.toHaveBeenCalled();
    });

    it('returns a cached confirmed "not found" (null) without calling axios', async () => {
      mockedGetCachedGcName.mockReturnValue({
        name: null,
        cachedAt: Date.now(),
        confirmed: true,
      });

      const name = await scrapeGamersClubName(STEAM_ID);

      expect(name).toBeNull();
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });
  });

  describe('cache/status result (notFound signal for the Vercel cache)', () => {
    it('marks a cached null as a confirmed not-found', async () => {
      mockedGetCachedGcName.mockReturnValueOnce({
        name: null,
        cachedAt: Date.now(),
        confirmed: true,
      });

      const result = await scrapeGamersClubNameWithStatus(STEAM_ID);

      expect(result).toEqual({ name: null, notFound: true });
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('does NOT mark an UNCONFIRMED cached null as a confirmed not-found', async () => {
      mockedGetCachedGcName.mockReturnValueOnce({
        name: null,
        cachedAt: Date.now(),
        confirmed: false,
      });

      const result = await scrapeGamersClubNameWithStatus(STEAM_ID, false);

      // A cached null that was never confirmed by GamersClub means "we don't
      // know", not "this player has no profile" — reporting it as a miss
      // would pin the card to "no GC profile" for the route's 3-day cache.
      expect(result).toEqual({ name: null, notFound: false });
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('does NOT mark an allowScrape=false cache miss as not-found', async () => {
      mockedGetCachedGcName.mockReturnValue(null);

      const result = await scrapeGamersClubNameWithStatus(STEAM_ID, false);

      expect(result).toEqual({ name: null, notFound: false });
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('marks a GamersClub-confirmed miss as not-found after caching it', async () => {
      mockedGetCachedGcName
        .mockReturnValueOnce(null)
        .mockReturnValueOnce({
          name: null,
          cachedAt: Date.now(),
          confirmed: true,
        });
      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: '',
      });

      const result = await scrapeGamersClubNameWithStatus(STEAM_ID);

      expect(result).toEqual({
        name: null,
        notFound: true,
        liveScraped: true,
      });
      // The miss is cached as CONFIRMED — that is the only way it may be
      // reported upstream as "this player has no GamersClub profile".
      expect(mockedSetCachedGcName).toHaveBeenCalledWith(STEAM_ID, null, true);
    });

    it('does NOT mark a parser miss (profile loaded, no Nome field) as not-found', async () => {
      mockedGetCachedGcName.mockReturnValue(null);
      mockedAxios.get
        .mockResolvedValueOnce({
          status: 307,
          headers: { location: '/player/123' },
          data: '',
        })
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: '<div class="gc-list-item"><h6>Outro</h6></div>',
        });

      const result = await scrapeGamersClubNameWithStatus(STEAM_ID);

      expect(result).toEqual({
        name: null,
        notFound: false,
        liveScraped: true,
      });
      expect(mockedSetCachedGcName).not.toHaveBeenCalled();
    });
  });

  describe('stale entries (freshness window)', () => {
    it('re-scrapes a stale entry when scraping is allowed and caches the fresh name', async () => {
      mockedGetCachedGcName.mockReturnValue({
        name: 'Old Nickname',
        cachedAt: Date.now() - 31 * 24 * 60 * 60 * 1000,
      });
      mockedIsGcNameEntryStale.mockReturnValue(true);
      mockedAxios.get
        .mockResolvedValueOnce({
          status: 307,
          headers: { location: '/player/123' },
          data: '',
        })
        .mockResolvedValueOnce({
          status: 200,
          headers: {},
          data: `
            <div class="gc-list-item">
              <h6 class="gc-list-title">Nome</h6>
              <p class="gc-list-text">New Nickname</p>
            </div>
          `,
        });

      const result = await scrapeGamersClubNameWithStatus(STEAM_ID);

      expect(result).toEqual({
      name: 'New Nickname',
      notFound: false,
      liveScraped: true,
    });
      expect(mockedAxios.get).toHaveBeenCalledTimes(2);
      expect(mockedSetCachedGcName).toHaveBeenCalledWith(
        STEAM_ID,
        'New Nickname',
      );
    });

    it('serves the stale entry as-is when scraping is disabled', async () => {
      mockedGetCachedGcName.mockReturnValue({
        name: 'Old Nickname',
        cachedAt: Date.now() - 31 * 24 * 60 * 60 * 1000,
      });
      mockedIsGcNameEntryStale.mockReturnValue(true);

      const result = await scrapeGamersClubNameWithStatus(STEAM_ID, false);

      expect(result).toEqual({ name: 'Old Nickname', notFound: false });
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('falls back to the stale entry when the refresh fails', async () => {
      mockedGetCachedGcName.mockReturnValue({
        name: 'Old Nickname',
        cachedAt: Date.now() - 31 * 24 * 60 * 60 * 1000,
      });
      mockedIsGcNameEntryStale.mockReturnValue(true);
      // Missing cookie -> the refresh throws before any request goes out.
      delete process.env.GAMERSCLUB_SESSION_COOKIE;

      const result = await scrapeGamersClubNameWithStatus(STEAM_ID);

      // A failed refresh must not turn into "no GC profile" — the last
      // known good name is still the best answer we have.
      expect(result).toEqual({
        name: 'Old Nickname',
        notFound: false,
        authError: {
          cause: 'missing_credentials',
          message: expect.any(String),
        },
      });
      expect(mockedAxios.get).not.toHaveBeenCalled();
      expect(mockedSetCachedGcName).not.toHaveBeenCalled();
    });
  });

  describe('allowScrape parameter', () => {
    it('returns the name if in cache even when allowScrape is false', async () => {
      mockedGetCachedGcName.mockReturnValue({
        name: 'Cached Player',
        cachedAt: Date.now(),
      });

      const name = await scrapeGamersClubName(STEAM_ID, false);

      expect(name).toBe('Cached Player');
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('returns null and does NOT call axios when allowScrape is false and not in cache', async () => {
      mockedGetCachedGcName.mockReturnValue(null);

      const name = await scrapeGamersClubName(STEAM_ID, false);

      expect(name).toBeNull();
      expect(mockedAxios.get).not.toHaveBeenCalled();
      expect(mockedSetCachedGcName).not.toHaveBeenCalled();
    });
  });

  it('returns null without calling axios when the session cookie env var is missing', async () => {
    delete process.env.GAMERSCLUB_SESSION_COOKIE;

    const name = await scrapeGamersClubName(STEAM_ID);

    expect(name).toBeNull();
    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockedSetCachedGcName).not.toHaveBeenCalled();
  });

  it('returns null without calling axios when the cf_clearance env var is missing', async () => {
    delete process.env.GAMERSCLUB_CF_CLEARANCE;

    const name = await scrapeGamersClubName(STEAM_ID);

    expect(name).toBeNull();
    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockedSetCachedGcName).not.toHaveBeenCalled();
  });

  it('sends gclubsess + cf_clearance cookies and the default UA on both requests', async () => {    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <div class="gc-list-item">
            <h6 class="gc-list-title">Nome</h6>
            <p class="gc-list-text">Jöhn Test</p>
          </div>
        `,
      });

    const name = await scrapeGamersClubName(STEAM_ID);

    expect(name).toBe('Jöhn Test');
    expect(mockedAxios.get).toHaveBeenCalledTimes(2);
    for (const callIndex of [1, 2] as const) {
      expect(mockedAxios.get).toHaveBeenNthCalledWith(
        callIndex,
        expect.anything(),
        expect.objectContaining({
          headers: expect.objectContaining({
            Cookie: 'gclubsess=fake-session-value; cf_clearance=fake-clearance-value',
            'User-Agent': DEFAULT_GAMERSCLUB_USER_AGENT,
          }),
        }),
      );
    }
  });

  it('uses GAMERSCLUB_USER_AGENT override when set (must stay in sync with the clearance UA)', async () => {
    process.env.GAMERSCLUB_USER_AGENT = 'Custom-UA/1.0';

    mockedAxios.get.mockResolvedValueOnce({
      status: 200,
      headers: {},
      data: '',
    });

    await scrapeGamersClubName(STEAM_ID);

    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        headers: expect.objectContaining({ 'User-Agent': 'Custom-UA/1.0' }),
      }),
    );
  });

  it('returns null and caches a confirmed miss when the search responds 2xx (no redirect = player not found)', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      status: 200,
      headers: {},
      data: '',
    });

    const name = await scrapeGamersClubName(STEAM_ID);

    expect(name).toBeNull();
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    expect(mockedSetCachedGcName).toHaveBeenCalledWith(STEAM_ID, null, true);
  });

  it('does NOT cache when the search returns an unexpected/ambiguous status', async () => {
    // Bypasses the real validateStatus (axios itself is mocked here), so
    // this exercises resolvePlayerUrl's 'unknown' branch directly — a
    // status that isn't 2xx or 307 slipping through.
    mockedAxios.get.mockResolvedValueOnce({
      status: 418,
      headers: {},
      data: '',
    });

    const name = await scrapeGamersClubName(STEAM_ID);

    expect(name).toBeNull();
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    expect(mockedSetCachedGcName).not.toHaveBeenCalled();
  });

  it('follows the 307 redirect, fetches the profile, extracts and caches the name', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <div class="gc-list-item">
            <h6 class="gc-list-title">Nome</h6>
            <p class="gc-list-text">Jöhn Test</p>
          </div>
        `,
      });

    const name = await scrapeGamersClubName(STEAM_ID);

    expect(name).toBe('Jöhn Test');
    expect(mockedAxios.get).toHaveBeenCalledTimes(2);
    expect(mockedAxios.get).toHaveBeenNthCalledWith(
      2,
      'https://gamersclub.com.br/player/123',
      expect.anything(),
    );
    expect(mockedSetCachedGcName).toHaveBeenCalledWith(STEAM_ID, 'Jöhn Test');
  });

  it('does NOT treat the 307 redirect as a retry-worthy error (regression check for the old try/catch flow)', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({ status: 200, headers: {}, data: '<div></div>' });

    await scrapeGamersClubName(STEAM_ID);

    // Exactly 2 calls (search + profile) — if the 307 were still being
    // thrown as an AxiosError and caught by withRetry, this would either
    // retry the search needlessly or throw depending on shouldRetry.
    expect(mockedAxios.get).toHaveBeenCalledTimes(2);
  });

  it('retries a 429 on the search step and eventually succeeds', async () => {
    mockedAxios.get
      .mockRejectedValueOnce(makeAxiosError(429))
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <div class="gc-list-item">
            <h6 class="gc-list-title">Nome</h6>
            <p class="gc-list-text">Mary Test</p>
          </div>
        `,
      });

    const name = await scrapeGamersClubName(STEAM_ID);

    expect(name).toBe('Mary Test');
    expect(mockedAxios.get).toHaveBeenCalledTimes(3);
  });

  it('gives up without retrying on a definitive 4xx error (e.g. bad/expired cookie), and does not cache', async () => {
    mockedAxios.get.mockRejectedValue(makeAxiosError(403));

    const name = await scrapeGamersClubName(STEAM_ID);

    expect(name).toBeNull();
    // 403 is not 429/5xx -> isRetryableAxiosError says "don't retry"
    expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    expect(mockedSetCachedGcName).not.toHaveBeenCalled();
  });

  it('surfaces authError with session_expired on cache-miss 403 from GamersClub backend', async () => {
    mockedAxios.get.mockRejectedValueOnce(
      makeAxiosError(403, {
        'x-env-gc': 'Cluster',
        'content-type': 'application/json; charset=UTF-8',
      }),
    );

    const result = await scrapeGamersClubNameWithStatus(STEAM_ID);

    expect(result).toEqual({
      name: null,
      notFound: false,
      authError: {
        cause: 'session_expired',
        message: expect.any(String),
      },
    });
    expect(mockedSetCachedGcName).not.toHaveBeenCalled();
  });

  it('serves stale cached name while still surfacing authError on a Cloudflare 403 refresh', async () => {
    mockedGetCachedGcName.mockReturnValue({
      name: 'Old Nickname',
      cachedAt: Date.now() - 31 * 24 * 60 * 60 * 1000,
    });
    mockedIsGcNameEntryStale.mockReturnValue(true);
    mockedAxios.get.mockRejectedValueOnce(
      makeAxiosError(403, { 'cf-mitigated': 'challenge' }),
    );

    const result = await scrapeGamersClubNameWithStatus(STEAM_ID);

    expect(result).toEqual({
      name: 'Old Nickname',
      notFound: false,
      authError: {
        cause: 'cloudflare_challenge',
        message: expect.any(String),
      },
    });
  });

  it('surfaces missing_credentials authError when session cookie is missing', async () => {
    delete process.env.GAMERSCLUB_SESSION_COOKIE;

    const result = await scrapeGamersClubNameWithStatus(STEAM_ID);

    expect(result).toEqual({
      name: null,
      notFound: false,
      authError: {
        cause: 'missing_credentials',
        message: expect.any(String),
      },
    });
  });

  it('returns null and does NOT cache when the profile page has no matching name field', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({ status: 200, headers: {}, data: '<div></div>' });

    const name = await scrapeGamersClubName(STEAM_ID);

    expect(name).toBeNull();
    // Ambiguous outcome (page loaded fine, but the expected field wasn't
    // there) — could mean GamersClub changed their HTML, so this must
    // never get baked into a 90-day cached miss.
    expect(mockedSetCachedGcName).not.toHaveBeenCalled();
  });
});

describe('scrapeGamersClubBan', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetRateLimiter();
    setMinDelay(5);
    setMaxDelay(50);
    process.env.GAMERSCLUB_SESSION_COOKIE = 'fake-session-value';
    process.env.GAMERSCLUB_CF_CLEARANCE = 'fake-clearance-value';
    delete process.env.GAMERSCLUB_USER_AGENT;
    mockedGetCachedGcName.mockReturnValue(null);
    (mockedAxios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (err: unknown) => !!(err as { isAxiosError?: boolean })?.isAxiosError,
    );
  });

  it('marks a profile as not banned when it has no ban alert', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Eay- | Jogador | Gamers Club</title>
          <div class="gc-list-item">
            <h6 class="gc-list-title">Nome</h6>
            <p class="gc-list-text">Eay-</p>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.banned).toBe(false);
    expect(ban.banReason).toBeNull();
    expect(ban.name).toBe('Eay-');
  });

  it('marks a profile as banned (PT) when it renders the MEMBRO BANIDO alert and extracts the reason', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - daaula - Player</title>
          <div class="center alert alert-danger">
            <strong class="alert-color">MEMBRO BANIDO NA GAMERS CLUB</strong><br>
            <strong>Motivo:</strong>
            <span class="primary-color">Usuário banido pelo Gamers Club Anti-Cheat</span>
          </div>
          <div class="gc-list-item">
            <h6 class="gc-list-title">Nome</h6>
            <p class="gc-list-text">daaula</p>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.banned).toBe(true);
    expect(ban.banReason).toBe('Usuário banido pelo Gamers Club Anti-Cheat');
  });

  it('marks a profile as banned (EN) when it renders the MEMBER BANNED alert and extracts the reason', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - daaula - Player</title>
          <div class="center alert alert-danger">
            <strong class="alert-color">MEMBER BANNED AT GAMERS CLUB</strong><br>
            <strong>Reason:</strong>
            <span class="primary-color">User banned by Gamers Club Anti-Cheat</span>
          </div>
          <div class="gc-list-item">
            <h6 class="gc-list-title">Nome</h6>
            <p class="gc-list-text">daaula</p>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.banned).toBe(true);
    expect(ban.banReason).toBe('User banned by Gamers Club Anti-Cheat');
  });

  it('scopes the reason to the ban alert container when the page has other .alert-danger blocks', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - daaula - Player</title>
          <div class="alert alert-danger notice">
            <span class="primary-color">Unrelated site-wide warning</span>
          </div>
          <div class="center alert alert-danger">
            <strong class="alert-color">MEMBRO BANIDO NA GAMERS CLUB</strong><br>
            <strong>Motivo:</strong>
            <span class="primary-color">Usuário banido pelo Gamers Club Anti-Cheat</span>
          </div>
          <div class="gc-list-item">
            <h6 class="gc-list-title">Nome</h6>
            <p class="gc-list-text">daaula</p>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.banned).toBe(true);
    expect(ban.banReason).toBe('Usuário banido pelo Gamers Club Anti-Cheat');
  });

  it('does NOT flag a profile merely because the nickname starts with "Punishment"', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - Punishment - Player</title>
          <div class="gc-list-item">
            <h6 class="gc-list-title">Nome</h6>
            <p class="gc-list-text">Punishment</p>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.banned).toBe(false);
    expect(ban.banReason).toBeNull();
  });

  it('extracts the session/match counter (pt: Partidas) as `sessions`', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - aaaa - Player</title>
          <div class="gc-list-item">
            <h6 class="gc-list-title">Nome</h6>
            <p class="gc-list-text">aaaa</p>
          </div>
          <div class="gc-card-history">
            <h4 class="gc-card-history-title">Lobby</h4>
            <div class="gc-card-history-content">
              <p class="gc-card-history-text">1.250 <span>Partidas</span></p>
            </div>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.banned).toBe(false);
    expect(ban.name).toBe('aaaa');
    expect(ban.sessions).toBe(1250);
  });

  it('extracts the session counter (en: Matches) as `sessions`', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - bbbb - Player</title>
          <div class="gc-card-history">
            <h4 class="gc-card-history-title">Lobby</h4>
            <div class="gc-card-history-content">
              <p class="gc-card-history-text">75 <span>Matches</span></p>
            </div>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.sessions).toBe(75);
  });

  it('sums the counters across all history cards (e.g. sequential CS:GO + CS2 lobbies)', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - dddd - Player</title>
          <div class="gc-card-history">
            <h4 class="gc-card-history-title">19 a 21</h4>
            <div class="gc-card-history-content">
              <p class="gc-card-history-text">3 <span>Partidas</span></p>
            </div>
          </div>
          <div class="gc-card-history">
            <h4 class="gc-card-history-title">Lobby</h4>
            <div class="gc-card-history-content">
              <p class="gc-card-history-text">2.500 <span>Partidas</span></p>
            </div>
          </div>
          <div class="gc-card-history">
            <h4 class="gc-card-history-title">Pro</h4>
            <div class="gc-card-history-content">
              <p class="gc-card-history-text">92 <span>Partidas</span></p>
            </div>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.sessions).toBe(2595); // 3 + 2500 + 92 (sum, not max)
  });

  it('matches the counter label as a whole word (and singular "Partida")', async () => {
    // The regex matches "Partida"/"Partidas" as whole words, so a card whose
    // label is singular "1 Partida" still counts.
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - sng - Player</title>
          <div class="gc-card-history">
            <h4 class="gc-card-history-title">Lobby</h4>
            <div class="gc-card-history-content">
              <p class="gc-card-history-text">1 <span>Partida</span></p>
            </div>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.sessions).toBe(1);
  });

  it('does NOT treat a longer word containing "partida" as a counter (whole-word guard)', async () => {
    // Sanity-check the whole-word regex: a word like "partidaria" embeds the
    // substring "partida" but is NOT the counter word "Partida(s)". The old
    // `.includes('partida')` would have counted it as a match; `\bpartidas?\b`
    // correctly rejects it (no word boundary after "partida" before "ria").
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - lbl2 - Player</title>
          <div class="gc-card-history">
            <h4 class="gc-card-history-title">Histórico (partidaria)</h4>
            <div class="gc-card-history-content">
              <p class="gc-card-history-text">100 <span>partidaria</span></p>
            </div>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.sessions).toBeNull();
  });

  it('regression: sums two identical Lobby cards (CS:GO 15 + CS2 6 = 21)', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - eeee - Player</title>
          <div class="gc-card-history">
            <h4 class="gc-card-history-title">Lobby</h4>
            <div class="gc-card-history-content">
              <p class="gc-card-history-text">6 <span>Partidas</span></p>
            </div>
          </div>
          <div class="gc-card-history">
            <h4 class="gc-card-history-title">Lobby</h4>
            <div class="gc-card-history-content">
              <p class="gc-card-history-text">15 <span>Partidas</span></p>
            </div>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.sessions).toBe(21); // 15 + 6
  });

  it('sets sessions null when the profile has no recognizable activity counter', async () => {
    mockedAxios.get
      .mockResolvedValueOnce({
        status: 307,
        headers: { location: '/player/123' },
        data: '',
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: `
          <title>Gamers Club - cccc - Player</title>
          <div class="gc-list-item">
            <h6 class="gc-list-title">Nome</h6>
            <p class="gc-list-text">cccc</p>
          </div>
          <div class="gc-list-item">
            <h6 class="gc-list-title">Vitórias</h6>
            <p class="gc-list-text">10</p>
          </div>
        `,
      });

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban.sessions).toBeNull();
  });

  it('is best-effort on 403 errors and surfaces classified authError', async () => {
    mockedAxios.get.mockRejectedValue(
      makeAxiosError(403, { 'x-env-gc': 'Cluster' }),
    );

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban).toEqual({
      name: null,
      banned: false,
      banReason: null,
      sessions: null,
      authError: {
        cause: 'session_expired',
        message: expect.any(String),
      },
    });
  });

  it('does NOT attach authError on non-403 server/network errors', async () => {
    mockedAxios.get.mockRejectedValue(makeAxiosError(500));

    const ban = await scrapeGamersClubBan(STEAM_ID);

    expect(ban).toEqual({
      name: null,
      banned: false,
      banReason: null,
      sessions: null,
    });
    expect(ban.authError).toBeUndefined();
  });
});
