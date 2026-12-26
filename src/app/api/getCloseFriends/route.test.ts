/**
 * @jest-environment node
 */

import MAX_CLOSE_FRIENDS from '@/lib/closeFriendsLimits';
import getSteamApiKey from '@/lib/getSteamApiKey';
import { SteamCallTimeoutError } from '@/lib/withTimeout';

export {};

const mockGetUserFriends = jest.fn();
const mockGetUserSummary = jest.fn();
const mockResolve = jest.fn();

jest.mock('steamapi', () =>
  jest.fn().mockImplementation(() => ({
    getUserFriends: mockGetUserFriends,
    getUserSummary: mockGetUserSummary,
    resolve: mockResolve,
  })),
);

jest.mock('../../../lib/getSteamApiKey');

// The route limiter is module-scoped (10/60s): without this mock every POST
// in the file shares one bucket and adding a test can 429 a later one.
// Same pattern as recordAnalytics/route.test.ts — default allow-all; the
// dedicated rate-limit describe below re-requires the route with the real
// limiter via resetModules + requireActual.
jest.mock('../../../lib/rateLimit', () => ({
  createRateLimiter: jest
    .fn()
    .mockReturnValue({ isRateLimited: jest.fn(() => false) }),
  getRequestIp: jest.fn(() => 'test-ip'),
}));

const mockedGetSteamApiKey = jest.mocked(getSteamApiKey);

mockedGetSteamApiKey.mockReturnValue('fake-steam-api-key');

const { POST } = require('./route') as typeof import('./route');

const makeRequest = (body: unknown): Request =>
  new Request('http://localhost/api/getCloseFriends', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('POST /api/getCloseFriends — request validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockResolve.mockResolvedValue('76561198000000000');
  });

  it('returns 400 if target is missing', async () => {
    const res = await POST(makeRequest({}));
    expect(res.status).toBe(400);
  });

  it('returns 400 if body is not a plain object (null, array, primitive)', async () => {
    for (const badBody of [null, [], 'target', 123]) {
      // eslint-disable-next-line no-await-in-loop
      const res = await POST(makeRequest(badBody));
      expect(res.status).toBe(400);
    }
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('returns 200 with [] when getUserFriends returns a non-array (Array.isArray runs before slice)', async () => {
    mockGetUserFriends.mockResolvedValueOnce(null);

    const res = await POST(makeRequest({ target: 'target-user' }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.closeFriends).toEqual([]);
    expect(mockGetUserSummary).not.toHaveBeenCalled();
  });

  it('bounds getFriendsOfFriends concurrency to at most 12 in-flight requests', async () => {
    const friends = Array.from({ length: 30 }, (_, i) => ({
      steamID: `7656119800000${String(i).padStart(4, '0')}`,
      friendedTimestamp: 1,
      relationship: 'friend',
    }));

    let inFlight = 0;
    let maxInFlight = 0;

    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === '76561198000000000') {
        return Promise.resolve(friends);
      }
      inFlight += 1;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      return new Promise((resolve) => {
        setTimeout(() => {
          inFlight -= 1;
          resolve([]);
        }, 5);
      });
    });
    mockGetUserSummary.mockImplementation((ids: string[]) =>
      Promise.resolve(ids.map((id) => ({ steamID: id, nickname: id }))),
    );

    const res = await POST(makeRequest({ target: 'target-user' }));

    expect(res.status).toBe(200);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(12);
  });

  it('returns 500 and handles SteamAPI errors gracefully', async () => {
    mockResolve.mockRejectedValueOnce(new Error('API Error'));
    const res = await POST(makeRequest({ target: 'target-user' }));
    expect(res.status).toBe(500);
  });
});

describe('POST /api/getCloseFriends — mutual connection counting', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calculates close friends based on mutual connections', async () => {
    mockResolve.mockResolvedValue('target-id');

    // Target has 2 friends: A and B, who are also mutual friends of
    // each other.
    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === 'target-id') {
        return Promise.resolve([
          { steamID: 'friend-A' },
          { steamID: 'friend-B' },
        ]);
      }
      if (id === 'friend-A') return Promise.resolve([{ steamID: 'friend-B' }]);
      if (id === 'friend-B') return Promise.resolve([{ steamID: 'friend-A' }]);
      return Promise.resolve([]);
    });

    mockGetUserSummary.mockResolvedValue([
      { steamID: 'friend-A', nickname: 'A' },
      { steamID: 'friend-B', nickname: 'B' },
    ]);

    const res = await POST(makeRequest({ target: 'target-user' }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.closeFriends).toHaveLength(2);
    // Both should have count 1 (A sees B once in friends lists, B sees A once)
    expect(data.closeFriends[0].count).toBe(1);
    expect(data.closeFriends[1].count).toBe(1);
  });
});

describe('POST /api/getCloseFriends — empty friends list', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockResolve.mockResolvedValue('76561198000000000');
  });

  it('returns 200 with [] without calling getUserSummary when the target has no friends', async () => {
    // Public profile, zero friends: steamapi's getUserSummary([]) would
    // throw 'No players found' (empty `steamids` → empty `players`), so
    // the route must short-circuit before calling it — this is the client
    // 'empty' visibility path, not an error.
    mockGetUserFriends.mockResolvedValue([]);

    const res = await POST(makeRequest({ target: 'somevanityurl' }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.closeFriends).toEqual([]);
    expect(mockGetUserSummary).not.toHaveBeenCalled();
  });

  it('aborts a non-empty list whose summaries all fail to resolve with 503 + warn (never a false empty)', async () => {
    // Upstream gap, not "no friends": when the target HAS friends but Steam
    // resolves NONE of their summaries (`No players found` from
    // getUserSummary), a 200 [] would be misread as "public but
    // friendless" (visibilityFromCloseFriends maps [] → 'empty'), polluting
    // analytics and scoring cheater over an empty network. The 503 keeps
    // the client's existing abort contract (visibility unset → NULL, honest
    // friendsLoadFailed toast, retryable) without paging as a 500 incident.
    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === '76561198000000000') {
        return Promise.resolve([
          {
            steamID: '76561198000000001',
            friendedTimestamp: 1,
            relationship: 'friend',
          },
        ]);
      }
      return Promise.resolve([]); // friends-of-friends lookups
    });
    mockGetUserSummary.mockRejectedValueOnce(new Error('No players found'));

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await POST(makeRequest({ target: 'somevanityurl' }));
      const data = await res.json();

      expect(res.status).toBe(503);
      expect(data.error.code).toBe('FRIENDS_DATA_UNAVAILABLE');
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('no resolvable summaries'),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('checks the typed error before text matchers (target containing "unauthorized" keeps its own code)', async () => {
    // The summaries-unavailable detail interpolates the raw target, so a
    // vanity target containing 'unauthorized' would match the
    // isSteamUnauthorizedError text pattern if instanceof ran second —
    // misclassifying a 503 gap as 400 FRIENDS_LIST_PRIVATE. Typed first
    // is load-bearing, not stylistic.
    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === '76561198000000000') {
        return Promise.resolve([
          {
            steamID: '76561198000000001',
            friendedTimestamp: 1,
            relationship: 'friend',
          },
        ]);
      }
      return Promise.resolve([]);
    });
    mockGetUserSummary.mockRejectedValueOnce(new Error('No players found'));

    const res = await POST(makeRequest({ target: 'unauthorized_vanity' }));
    const data = await res.json();

    expect(res.status).toBe(503);
    expect(data.error.code).toBe('FRIENDS_DATA_UNAVAILABLE');
  });

  it('maps a deleted/nonexistent target (getUserFriends throws No players found) to 400 + warn', async () => {
    // Prod case 76561199084954124: resolve succeeds on the in-range id,
    // then Steam has no record — classified AT THE ORIGIN (the target's
    // own getUserFriends wrapper throws TargetNotFoundError), never by
    // message text at the POST catch-all. Warn carries the target itself
    // (the POST URL has no identity): if a Steam glitch ever returns this
    // text for a VALID profile, the trace identifies it.
    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === '76561198000000000') {
        return Promise.reject(new Error('No players found'));
      }
      return Promise.resolve([]);
    });

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await POST(makeRequest({ target: '76561199084954124' }));
      const data = await res.json();

      expect(res.status).toBe(400);
      expect(data.error.code).toBe('INVALID_REQUEST');
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('76561199084954124'),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('never blames the target for a friend-of-friend lookup failure (per-friend errors stay swallowed)', async () => {
    // getFriendsOfFriends fans out over friends' own friend lists: a single
    // friend's getUserFriends throwing 'No players found' must not surface
    // as 400 "Invalid target" for the VALID target — the per-friend catch
    // warns and that friend simply counts zero mutuals.
    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === '76561198000000000') {
        return Promise.resolve([
          {
            steamID: '76561198000000001',
            friendedTimestamp: 1,
            relationship: 'friend',
          },
          {
            steamID: '76561198000000002',
            friendedTimestamp: 1,
            relationship: 'friend',
          },
        ]);
      }
      if (id === '76561198000000001') {
        return Promise.reject(new Error('No players found'));
      }
      return Promise.resolve([]);
    });
    mockGetUserSummary.mockResolvedValue([
      { steamID: '76561198000000001', nickname: 'Alice' },
      { steamID: '76561198000000002', nickname: 'Bob' },
    ]);

    const res = await POST(makeRequest({ target: 'somevanityurl' }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.closeFriends).toHaveLength(2);
  });
});

describe('POST /api/getCloseFriends — dropping unresolvable friends', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockResolve.mockResolvedValue('76561198000000000');
  });

  it('drops a friend whose Steam summary did not resolve instead of returning friend: null', async () => {
    const friends = [
      {
        steamID: '76561198000000001',
        friendedTimestamp: 1,
        relationship: 'friend',
      },
      {
        steamID: '76561198000000002',
        friendedTimestamp: 1,
        relationship: 'friend',
      },
    ];

    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === '76561198000000000') return Promise.resolve(friends);
      return Promise.resolve([]); // friends-of-friends lookups
    });

    // Only friend #1's summary resolves; friend #2's Steam summary comes
    // back missing (private profile / deleted account / API gap).
    mockGetUserSummary.mockResolvedValue([
      { steamID: '76561198000000001', nickname: 'Alice' },
    ]);

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const res = await POST(makeRequest({ target: 'somevanityurl' }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.closeFriends).toHaveLength(1);
    expect(data.closeFriends[0].friend.steamID).toBe('76561198000000001');
    expect(
      data.closeFriends.some((c: { friend: unknown }) => c.friend === null),
    ).toBe(false);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('1 close friend(s)'),
    );

    warnSpy.mockRestore();
  });

  it('returns all friends when every summary resolves (no warn, no drops)', async () => {
    const friends = [
      {
        steamID: '76561198000000001',
        friendedTimestamp: 1,
        relationship: 'friend',
      },
    ];

    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === '76561198000000000') return Promise.resolve(friends);
      return Promise.resolve([]);
    });
    mockGetUserSummary.mockResolvedValue([
      { steamID: '76561198000000001', nickname: 'Alice' },
    ]);

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const res = await POST(makeRequest({ target: 'somevanityurl' }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.closeFriends).toHaveLength(1);
    expect(warnSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('resolvable Steam summary'),
    );

    warnSpy.mockRestore();
  });

  it('uses the shared MAX_CLOSE_FRIENDS cap when slicing candidates', async () => {
    const manyFriends = Array.from({ length: 30 }, (_, i) => ({
      steamID: `7656119800000${String(i).padStart(4, '0')}`,
      friendedTimestamp: 1,
      relationship: 'friend',
    }));

    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === '76561198000000000') return Promise.resolve(manyFriends);
      return Promise.resolve([]);
    });

    let capturedSteamIdsRequested: string[] = [];
    mockGetUserSummary.mockImplementation((ids: string[]) => {
      capturedSteamIdsRequested = ids;
      return Promise.resolve(ids.map((id) => ({ steamID: id, nickname: id })));
    });

    const res = await POST(makeRequest({ target: 'somevanityurl' }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(capturedSteamIdsRequested).toHaveLength(MAX_CLOSE_FRIENDS);
    expect(data.closeFriends).toHaveLength(MAX_CLOSE_FRIENDS);
  });
});

describe('POST /api/getCloseFriends — error classification on getUserFriends(target)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockResolve.mockResolvedValue('76561198000000000');
  });

  // REGRESSION CHECK (see review item P1): getCloseFriends()'s internal
  // try/catch wraps ANY error from steam.getUserFriends(target) — including
  // a SteamCallTimeoutError from the withTimeout wrapper — into a plain
  // `new Error(...)`. That strips the type information the outer catch
  // relies on (`error instanceof SteamCallTimeoutError`), so a real
  // timeout on this specific call is misreported as a generic 500 instead
  // of the 504 TIMEOUT the route is supposed to return.
  //
  // This test currently FAILS against the unmodified route and should
  // pass once the inner catch re-throws SteamCallTimeoutError as-is
  // instead of wrapping it.
  it('propagates a timeout on getUserFriends(target) as 504, not 500', async () => {
    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === '76561198000000000') {
        return Promise.reject(
          new SteamCallTimeoutError(
            'getCloseFriends: steam.getUserFriends(target)',
            8000,
          ),
        );
      }
      return Promise.resolve([]);
    });

    const res = await POST(makeRequest({ target: 'somevanityurl' }));
    const data = await res.json();

    expect(res.status).toBe(504);
    expect(data.error.code).toBe('TIMEOUT');
  });

  it('maps an "Unauthorized" failure on getUserFriends(target) to 400 FRIENDS_LIST_PRIVATE (structured code contract)', async () => {
    mockGetUserFriends.mockImplementation((id: string) => {
      if (id === '76561198000000000') {
        return Promise.reject(new Error('Unauthorized'));
      }
      return Promise.resolve([]);
    });

    const res = await POST(makeRequest({ target: 'somevanityurl' }));
    const data = await res.json();

    expect(res.status).toBe(400);
    // Structured-code contract with the client classifier
    // (isPrivateFriendsError): the code — not the copy — is what the
    // degraded-mode detection keys on, so a message refactor must never
    // silently flip private lists back to the abort path.
    expect(data.error.code).toBe('FRIENDS_LIST_PRIVATE');
    expect(data.error.message).toBe(
      "Target's friends list is private or inaccessible.",
    );
  });
});

describe('POST /api/getCloseFriends — rate limiting', () => {
  it('returns 429 once the configured max requests/window is exceeded', async () => {
    jest.resetModules();

    jest.doMock('../../../lib/rateLimit', () =>
      jest.requireActual('../../../lib/rateLimit'),
    );

    jest.doMock('../../../lib/getSteamApiKey', () => ({
      __esModule: true,
      default: () => 'fake-steam-api-key',
    }));
    jest.doMock('steamapi', () =>
      jest.fn().mockImplementation(() => ({
        getUserFriends: jest.fn().mockResolvedValue([]),
        getUserSummary: jest.fn().mockResolvedValue([]),
        resolve: jest.fn().mockResolvedValue('76561198000000000'),
      })),
    );

    const { POST: RealPOST } = require('./route') as typeof import('./route');

    const req = () =>
      new Request('http://localhost/api/getCloseFriends', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-real-ip': '203.0.113.42',
        },
        body: JSON.stringify({ target: 'somevanityurl' }),
      });

    // RATE_LIMIT_MAX for this route is 10/60s.
    let lastRes: Response | undefined;
    for (let i = 0; i < 11; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      lastRes = await RealPOST(req());
    }

    expect(lastRes?.status).toBe(429);
    const data = await lastRes?.json();
    expect(data.error.code).toBe('RATE_LIMITED');

    jest.dontMock('../../../lib/getSteamApiKey');
    jest.dontMock('steamapi');

    jest.doMock('../../../lib/rateLimit', () => ({
      createRateLimiter: () => ({ isRateLimited: () => false }),
      getRequestIp: () => 'test-ip',
    }));
  });
});
