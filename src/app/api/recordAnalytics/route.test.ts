/**
 * @jest-environment node
 */

import { POST } from './route';
import { resetSearcherSessionWarnForTests } from '@/lib/watch/searcherAttribution';

jest.mock('@/lib/analytics/db', () => ({
  recordSearch: jest.fn(),
  consumeAntiLoopToken: jest.fn(),
  hashAntiLoopToken: jest.fn((token: string) => `hash:${token}`),
}));

jest.mock('@/lib/analytics/watchNotify', () => ({
  enqueueWatchNotification: jest.fn(),
}));

jest.mock('next/headers', () => ({
  cookies: jest.fn(),
}));

jest.mock('@/lib/watch/session', () => ({
  getSessionSteamId: jest.fn(),
}));

// Factory must not reference outer variables (TDZ: `import { POST }` runs
// before module-body consts). Expose the limiter's isRateLimited through the
// mocked module so the 429 test can flip it. Same trick works for resetting
// between tests because the module registry is per-file and the factory runs
// once, at first require.
jest.mock('@/lib/rateLimit', () => {
  const isRateLimited = jest.fn(() => false);
  return {
    createRateLimiter: jest.fn().mockReturnValue({ isRateLimited }),
    getRequestIp: jest.fn(() => 'test-ip'),
    __testIsRateLimited: isRateLimited,
  };
});

const { recordSearch, consumeAntiLoopToken, hashAntiLoopToken } = jest.requireMock(
  '@/lib/analytics/db',
) as {
  recordSearch: jest.Mock;
  consumeAntiLoopToken: jest.Mock;
  hashAntiLoopToken: jest.Mock;
};

const { enqueueWatchNotification } = jest.requireMock(
  '@/lib/analytics/watchNotify',
) as {
  enqueueWatchNotification: jest.Mock;
};

const { __testIsRateLimited } = jest.requireMock('@/lib/rateLimit') as {
  __testIsRateLimited: jest.Mock;
};

const { getSessionSteamId } = jest.requireMock('@/lib/watch/session') as {
  getSessionSteamId: jest.Mock;
};

const makeRequest = (
  overrides: {
    skipHeader?: string | null;
    userAgent?: string | null;
    jsonBody?: unknown;
    jsonError?: Error;
  } = {},
) => {
  const { skipHeader = null, userAgent = null, jsonBody = {}, jsonError } = overrides;
  return {
    method: 'POST',
    url: 'http://localhost:3000/api/recordAnalytics',
    headers: {
      get: jest.fn((name: string) => {
        const lower = name.toLowerCase();
        if (lower === 'x-analytics-skip-password') return skipHeader;
        if (lower === 'user-agent') return userAgent;
        return null;
      }),
    },
    json: jsonError
      ? jest.fn(() => Promise.reject(jsonError))
      : jest.fn(() => Promise.resolve(jsonBody)),
  } as any;
};

describe('POST /api/recordAnalytics', () => {
  const originalEnv = process.env;
  let originalDbUrl: string | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    // Default hook outcome (overridden per test): without this, tests where
    // recordSearch resolves would hit `void undefined.catch` in the route.
    enqueueWatchNotification.mockResolvedValue({
      enqueued: false,
      reason: 'not-active',
    });
    // clearAllMocks only clears call history, not implementations — reset the
    // limiter to "open" so a persistent mockReturnValue (exempt-skip test)
    // can't leak into the next test.
    __testIsRateLimited.mockReturnValue(false);
    // Anonymous by default (overridden per test): the session read is
    // best-effort, so most tests exercise the unattributed path.
    getSessionSteamId.mockResolvedValue(null);
    originalDbUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    process.env.ANALYTICS_SKIP_PASSWORD = 'test-password';
  });

  afterEach(() => {
    if (originalDbUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDbUrl;
    }
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('skips recording if the skip header matches the password', async () => {
    const res = await POST(makeRequest({ skipHeader: 'test-password' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ id: null, skipped: true });
    expect(recordSearch).not.toHaveBeenCalled();
  });

  it('skips crawler User-Agents without recording (bot traffic never pollutes the dashboard)', async () => {
    // A shared-link fetcher replaying the beacon: skipped like the owner
    // skip — and, like it, exempt from the rate limiter (bot hits must
    // neither write rows nor burn limiter buckets).
    const res = await POST(
      makeRequest({
        userAgent: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
        jsonBody: { profile: { steamId: '76561198000000000' } },
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ id: null, skipped: true, reason: 'bot' });
    expect(recordSearch).not.toHaveBeenCalled();
    expect(enqueueWatchNotification).not.toHaveBeenCalled();
    expect(__testIsRateLimited).not.toHaveBeenCalled();
  });

  it('records normally for browser and unknown User-Agents (denylist, never allowlist)', async () => {
    recordSearch.mockResolvedValue({ id: 'human-id' });

    for (const userAgent of [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/152.0.0.0',
      'curl/8.0.1',
      null,
    ]) {
      const res = await POST(
        makeRequest({
          userAgent,
          jsonBody: { profile: { steamId: '76561198000000000' }, friends: [] },
        }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, id: 'human-id' });
    }
    expect(recordSearch).toHaveBeenCalledTimes(3);
  });

  it('rejects with 429 when the per-IP write rate limit is hit', async () => {
    __testIsRateLimited.mockReturnValueOnce(true);

    const res = await POST(
      makeRequest({ jsonBody: { profile: { steamId: '76561198000000000' } } }),
    );

    expect(res.status).toBe(429);
    expect(recordSearch).not.toHaveBeenCalled();
    expect(__testIsRateLimited).toHaveBeenCalledWith('test-ip');
  });

  it('exempts a valid skip header from the rate limit (owner calls do no writes)', async () => {
    __testIsRateLimited.mockReturnValue(true);

    const res = await POST(makeRequest({ skipHeader: 'test-password' }));

    expect(res.status).toBe(200);
    expect(__testIsRateLimited).not.toHaveBeenCalled();
    expect(recordSearch).not.toHaveBeenCalled();
  });

  it('still rate-limits an invalid skip password (brute-force throttle kept)', async () => {
    __testIsRateLimited.mockReturnValueOnce(true);

    const res = await POST(makeRequest({ skipHeader: 'wrong-password' }));

    expect(res.status).toBe(429);
    expect(__testIsRateLimited).toHaveBeenCalledWith('test-ip');
  });

  it('skips recording without DATABASE_URL', async () => {
    delete process.env.DATABASE_URL;
    const res = await POST(
      makeRequest({ jsonBody: { profile: { steamId: '76561198000000000' } } }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ id: null, skipped: true });
    expect(recordSearch).not.toHaveBeenCalled();
  });

  it('validates the body BEFORE the DATABASE_URL skip (garbage is 400, never a silent skip)', async () => {
    // Pins the validation-first order: a malformed body with no DB
    // configured answers 400, not 200 { skipped: true } — fail fast on
    // caller bugs instead of hiding them behind an env-dependent skip.
    delete process.env.DATABASE_URL;
    const res = await POST(makeRequest({ jsonBody: { profile: {} } }));

    expect(res.status).toBe(400);
    expect(recordSearch).not.toHaveBeenCalled();
  });

  it('consumes a valid anti-loop token and skips without recording', async () => {
    // The token the bot embedded in the player-page link: the route hashes
    // it and consumes the hash atomically, so a forged token can never
    // suppress a real search (see next test).
    consumeAntiLoopToken.mockResolvedValue(true);

    const res = await POST(
      makeRequest({
        jsonBody: {
          profile: { steamId: '76561198000000000' },
          antiLoopToken: 'ab'.repeat(32),
        },
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ id: null, skipped: true, reason: 'anti_loop' });
    expect(consumeAntiLoopToken).toHaveBeenCalledWith(
      '76561198000000000',
      `hash:${'ab'.repeat(32)}`,
    );
    expect(recordSearch).not.toHaveBeenCalled();
    expect(enqueueWatchNotification).not.toHaveBeenCalled();
  });

  it('records normally on a forged anti-loop token (no bypass)', async () => {
    // P0 regression net: a client-invented token must never suppress a
    // notification — the consume finds nothing and the search records
    // like any other, silently (stale links are normal user behavior).
    consumeAntiLoopToken.mockResolvedValue(false);
    recordSearch.mockResolvedValue({ id: 'unittest-id' });

    const res = await POST(
      makeRequest({
        jsonBody: {
          profile: { steamId: '76561198000000000' },
          antiLoopToken: 'ff'.repeat(32),
        },
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, id: 'unittest-id' });
    // Single round trip: consume is attempted (hash of the forged token
    // matches nothing) and the search records normally.
    expect(consumeAntiLoopToken).toHaveBeenCalledWith(
      '76561198000000000',
      `hash:${'ff'.repeat(32)}`,
    );
    expect(recordSearch).toHaveBeenCalledTimes(1);
  });

  it('records normally when the anti-loop consume throws (fail-open, never a 500 for a plain search)', async () => {
    // A DB blip inside the secondary suppression feature must degrade to
    // "record normally": the search is the product, the loop guard is not.
    consumeAntiLoopToken.mockRejectedValue(new Error('db down'));
    recordSearch.mockResolvedValue({ id: 'unittest-id' });

    const res = await POST(
      makeRequest({
        jsonBody: {
          profile: { steamId: '76561198000000000' },
          antiLoopToken: 'ab'.repeat(32),
        },
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, id: 'unittest-id' });
    expect(recordSearch).toHaveBeenCalledTimes(1);
  });

  it('ignores oversized antiLoopToken (> 128 chars) before hashing and records normally', async () => {
    recordSearch.mockResolvedValue({ id: 'unittest-id' });

    const res = await POST(
      makeRequest({
        jsonBody: {
          profile: { steamId: '76561198000000000' },
          antiLoopToken: 'a'.repeat(129),
        },
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, id: 'unittest-id' });
    expect(hashAntiLoopToken).not.toHaveBeenCalled();
    expect(consumeAntiLoopToken).not.toHaveBeenCalled();
    expect(recordSearch).toHaveBeenCalledTimes(1);
  });

  it('attributes the search to the session identity when logged in', async () => {
    recordSearch.mockResolvedValue({ id: 'owned-id' });
    getSessionSteamId.mockResolvedValue('76561198000000001');

    const res = await POST(
      makeRequest({
        jsonBody: {
          profile: { steamId: '76561198000000000' },
          friends: [],
          // A forged client-side id must never win: the route ignores the
          // body (the parser drops the field) and uses the session only.
          searcherSteamId: '76561198000000002',
        },
      }),
    );

    expect(res.status).toBe(200);
    expect(recordSearch).toHaveBeenCalledWith(
      expect.objectContaining({ searcherSteamId: '76561198000000001' }),
    );
  });

  it('records anonymously when the session read fails (fail-open, never 500)', async () => {
    recordSearch.mockResolvedValue({ id: 'anon-id' });
    getSessionSteamId.mockRejectedValue(new Error('seal blown'));

    const res = await POST(
      makeRequest({
        jsonBody: {
          profile: { steamId: '76561198000000000' },
          friends: [],
        },
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, id: 'anon-id' });
    expect(recordSearch).toHaveBeenCalledWith(
      expect.objectContaining({ searcherSteamId: null }),
    );
  });

  it('logs a sick session store once per process (fail-open stays loud)', async () => {
    // A persistently broken session store would turn every search
    // anonymous with zero signal — the route still records (never 500s
    // a search) but says so once, not once per beacon.
    resetSearcherSessionWarnForTests();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    recordSearch.mockResolvedValue({ id: 'anon-id' });
    getSessionSteamId.mockRejectedValue(new Error('seal blown'));
    const jsonBody = {
      profile: { steamId: '76561198000000000' },
      friends: [],
    };

    await POST(makeRequest({ jsonBody }));
    await POST(makeRequest({ jsonBody }));

    const attributionLogs = errorSpy.mock.calls.filter((call) =>
      String(call[0]).includes('searcher attribution skipped'),
    );
    expect(attributionLogs).toHaveLength(1);
    errorSpy.mockRestore();
  });

  it('records a valid payload directly into Turso', async () => {
    recordSearch.mockResolvedValue({ id: 'unittest-id' });

    const res = await POST(
      makeRequest({
        jsonBody: {
          profile: { steamId: '76561198000000000', nickname: 'Alice' },
          friends: [],
          device: 'desktop',
          durationMs: 900,
        },
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, id: 'unittest-id' });
    expect(recordSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        profile: expect.objectContaining({ steamId: '76561198000000000' }),
        device: 'desktop',
        durationMs: 900,
      }),
    );
  });

  it('returns 400 when profile/steamId is missing', async () => {
    const res = await POST(makeRequest({ jsonBody: { profile: {} } }));
    expect(res.status).toBe(400);
    expect(recordSearch).not.toHaveBeenCalled();
  });

  it('returns 400 on malformed JSON', async () => {
    const res = await POST(makeRequest({ jsonError: new SyntaxError('bad') }));
    expect(res.status).toBe(400);
  });

  it('logs malformed JSON at warn, never error (probes stay out of errors.log)', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await POST(
        makeRequest({ jsonError: new SyntaxError('bad') }),
      );
      expect(res.status).toBe(400);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('malformed JSON body'),
      );
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('returns 500 when the Turso write fails', async () => {
    recordSearch.mockRejectedValue(new Error('db down'));
    const res = await POST(
      makeRequest({ jsonBody: { profile: { steamId: '76561198000000000' } } }),
    );
    expect(res.status).toBe(500);
  });

  it('still 500s when a SyntaxError comes from downstream, not the body (isolated parse)', async () => {
    // Pins the P1-1 contract: only req.json() failures take the benign-noise
    // 400+warn. A SyntaxError thrown by the DAL (or anything below the
    // parse) is a genuine bug and must stay loud.
    recordSearch.mockRejectedValue(
      new SyntaxError('unexpected DAL JSON failure'),
    );
    const res = await POST(
      makeRequest({ jsonBody: { profile: { steamId: '76561198000000000' } } }),
    );
    expect(res.status).toBe(500);
  });

  it('fires the watch notify hook with the searched steamId and record id', async () => {
    recordSearch.mockResolvedValue({ id: 'search-hook-1' });
    enqueueWatchNotification.mockResolvedValue({ enqueued: true, eventId: 3 });

    const res = await POST(
      makeRequest({
        jsonBody: {
          profile: { steamId: '76561198000000000', nickname: 'Alice' },
          friends: [],
        },
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, id: 'search-hook-1' });
    expect(enqueueWatchNotification).toHaveBeenCalledTimes(1);
    expect(enqueueWatchNotification).toHaveBeenCalledWith(
      '76561198000000000',
      'search-hook-1',
      expect.objectContaining({ error: expect.any(Function) }),
    );
  });

  it('settles the notify hook before answering (serverless-safe enqueue)', async () => {
    recordSearch.mockResolvedValue({ id: 'search-awaited-hook' });
    // The route awaits the hook: when POST resolves, the hook promise has
    // settled. (Next 14.2 has no after()/waitUntil, so a floating promise
    // could be frozen with the serverless function — awaiting the fast
    // enqueue is what makes the notification reliable.)
    let hookSettled = false;
    enqueueWatchNotification.mockImplementation(() =>
      Promise.resolve({ enqueued: true, eventId: 4 }).then((result) => {
        hookSettled = true;
        return result;
      }),
    );

    const res = await POST(
      makeRequest({
        jsonBody: { profile: { steamId: '76561198000000000' }, friends: [] },
      }),
    );
    const body = await res.json();

    expect(hookSettled).toBe(true);
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, id: 'search-awaited-hook' });
    expect(enqueueWatchNotification).toHaveBeenCalledWith(
      '76561198000000000',
      'search-awaited-hook',
      expect.objectContaining({ error: expect.any(Function) }),
    );
  });

  it('still answers 200 when the notify hook itself rejects', async () => {
    recordSearch.mockResolvedValue({ id: 'search-hook-reject' });
    enqueueWatchNotification.mockRejectedValue(new Error('watch db down'));

    const res = await POST(
      makeRequest({
        jsonBody: { profile: { steamId: '76561198000000000' }, friends: [] },
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, id: 'search-hook-reject' });
  });

  it('skips the notify hook when recording is skipped (no DATABASE_URL)', async () => {
    delete process.env.DATABASE_URL;
    const res = await POST(
      makeRequest({ jsonBody: { profile: { steamId: '76561198000000000' } } }),
    );

    expect(res.status).toBe(200);
    expect(enqueueWatchNotification).not.toHaveBeenCalled();
  });
});
