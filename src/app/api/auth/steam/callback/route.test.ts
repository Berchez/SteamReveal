/**
 * @jest-environment node
 */

import { GET } from './route';

jest.mock('next/headers', () => ({
  cookies: jest.fn(),
}));

jest.mock('@/lib/watch/completeLogin', () => ({
  completeProvenLogin: jest.fn(),
  recordLoginFunnelStep: jest.fn(),
}));

jest.mock('@/lib/watch/pendingLogin', () => ({
  savePendingLogin: jest.fn(),
}));

jest.mock('@/lib/getSteamApiKey', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('@/lib/steamFriendList', () => ({
  isBotFriend: jest.fn(),
}));

// Passthrough by default: with real timers, an 8s timeout would slow the
// suite — the timeout test overrides this with a rejection.
jest.mock('@/lib/withTimeout', () => ({
  __esModule: true,
  default: jest.fn((promise: Promise<unknown>) => promise),
}));



jest.mock('@/lib/rateLimit', () => {
  const isRateLimited = jest.fn(() => false);
  return {
    createRateLimiter: jest.fn().mockReturnValue({ isRateLimited }),
    getRequestIp: jest.fn(() => 'test-ip'),
    __testIsRateLimited: isRateLimited,
  };
});

jest.mock('@/lib/watch/steamOpenId', () => ({
  isSafeNextPath: jest.requireActual('@/lib/watch/steamOpenId').isSafeNextPath,
  verifySteamAssertion: jest.fn(),
}));

const { cookies } = jest.requireMock('next/headers') as {
  cookies: jest.Mock;
};
const { __testIsRateLimited } = jest.requireMock('@/lib/rateLimit') as {
  __testIsRateLimited: jest.Mock;
};
const { savePendingLogin } = jest.requireMock('@/lib/watch/pendingLogin') as {
  savePendingLogin: jest.Mock;
};
const { completeProvenLogin, recordLoginFunnelStep } = jest.requireMock(
  '@/lib/watch/completeLogin',
) as {
  completeProvenLogin: jest.Mock;
  recordLoginFunnelStep: jest.Mock;
};
const getSteamApiKey = jest.requireMock('@/lib/getSteamApiKey').default as jest.Mock;
const { isBotFriend } = jest.requireMock('@/lib/steamFriendList') as {
  isBotFriend: jest.Mock;
};
const withTimeoutMock = jest.requireMock('@/lib/withTimeout').default as jest.Mock;
const { verifySteamAssertion } = jest.requireMock(
  '@/lib/watch/steamOpenId',
) as {
  verifySteamAssertion: jest.Mock;
};

const STEAM = '76561198000000001';
const BOT = '76561199000000001';
const BASE = 'http://localhost:3000';
const CALLBACK = `${BASE}/api/auth/steam/callback`;
const STATE = 'state-nonce-123';

const callbackUrl = (extra = '') =>
  `${CALLBACK}?openid.mode=id_res&openid.claimed_id=https%3A%2F%2Fsteamcommunity.com%2Fopenid%2Fid%2F${STEAM}&openid.sig=abc&next=/pt/watch${extra}`;

describe('GET /api/auth/steam/callback', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __testIsRateLimited.mockReturnValue(false);
    // Matching login-CSRF nonce by default; mismatch cases override it.
    cookies.mockReturnValue({
      get: (name: string) =>
        name === 'steamreveal_oauth_state' ? { value: STATE } : undefined,
    });
    verifySteamAssertion.mockResolvedValue(STEAM);
    savePendingLogin.mockResolvedValue(undefined);
    // Single-state gate defaults: configured env + an existing friend.
    getSteamApiKey.mockReturnValue('test-api-key');
    process.env.STEAM_BOT_STEAMID = BOT;
    isBotFriend.mockResolvedValue(true);
    // Shared completion defaults to the idempotent re-login (no welcome).
    completeProvenLogin.mockResolvedValue({ activated: false, locale: 'pt' });
  });

  afterEach(() => {
    delete process.env.STEAM_BOT_STEAMID;
    jest.restoreAllMocks();
  });

  it('verifies state, gates on friendship, and completes via the shared helper', async () => {
    // Pin the store identity: the completion (and its login-funnel ctx
    // read) must receive the REQUEST cookie store — the exact object
    // cookies() hands out — never a response store or a copy, or the CTA
    // cookie planted before the OpenID redirect would be unreadable.
    const requestStore = {
      get: (name: string) =>
        name === 'steamreveal_oauth_state' ? { value: STATE } : undefined,
    };
    cookies.mockReturnValue(requestStore);
    const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

    expect(res.status).toBe(302);
    // Repeat login (activated=false): no one-shot param on the landing.
    expect(res.headers.get('location')).toBe(`${BASE}/pt/watch`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(verifySteamAssertion).toHaveBeenCalledWith(expect.any(Object), {
      origin: BASE,
      pathname: '/api/auth/steam/callback',
      state: STATE,
      next: '/pt/watch',
    });
    expect(isBotFriend).toHaveBeenCalledTimes(1);
    expect(isBotFriend).toHaveBeenCalledWith('test-api-key', BOT, STEAM);
    // One call carries steamId + destination + log scope (the helper owns
    // ensure/record/welcome/seal — asserted in completeLogin.test.ts).
    expect(completeProvenLogin).toHaveBeenCalledTimes(1);
    expect(completeProvenLogin).toHaveBeenCalledWith(
      requestStore,
      STEAM,
      '/pt/watch',
      'steamCallback',
    );
    // Single-use nonce: consumed on success with matching cookie attributes…
    const clearedCookie = res.headers.get('set-cookie') ?? '';
    expect(clearedCookie).toContain('steamreveal_oauth_state=;');
    expect(clearedCookie).toContain('HttpOnly');
    expect(clearedCookie).toMatch(/SameSite=lax/i);
    expect(clearedCookie).toContain('Path=/');
    expect(clearedCookie).toContain('Max-Age=0');
  });

  it('first login (activated=true): lands with the one-shot watch param', async () => {
    completeProvenLogin.mockResolvedValueOnce({
      activated: true,
      locale: 'pt',
    });

    const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${BASE}/pt/watch?watch=new`);
  });

  it('confirm-lane re-login (activated=false): lands clean, no watch param', async () => {
    // Pending-preservation lives in the shared helper (pinned there and
    // in the DAL) — the route just honors activated=false.
    completeProvenLogin.mockResolvedValueOnce({ activated: false, locale: 'pt' });

    const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${BASE}/pt/watch`);
    expect(completeProvenLogin).toHaveBeenCalledTimes(1);
  });

  it('rejects mismatched, missing, or absent state before touching Steam or the gate', async () => {
    for (const url of [
      `${callbackUrl()}&state=wrong-nonce`,
      `${callbackUrl()}`,
    ]) {
      const res = await GET(new Request(url));
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(`${BASE}/pt/watch?auth=error`);
    }

    cookies.mockReturnValue({ get: () => undefined });
    const noCookie = await GET(new Request(`${callbackUrl()}&state=${STATE}`));
    expect(noCookie.headers.get('location')).toBe(
      `${BASE}/pt/watch?auth=error`,
    );

    expect(verifySteamAssertion).not.toHaveBeenCalled();
    expect(isBotFriend).not.toHaveBeenCalled();
    expect(completeProvenLogin).not.toHaveBeenCalled();
  });

  it('rejects duplicate openid.*, state, or next query keys before touching Steam', async () => {
    const duplicateCases = [
      {
        url: `${callbackUrl()}&state=${STATE}&openid.claimed_id=https%3A%2F%2Fsteamcommunity.com%2Fopenid%2Fid%2F76561198000000002`,
        expectedLocation: `${BASE}/pt/watch?auth=error`,
      },
      {
        url: `${callbackUrl()}&state=${STATE}&state=other`,
        expectedLocation: `${BASE}/pt/watch?auth=error`,
      },
      {
        url: `${callbackUrl()}&state=${STATE}&next=/en/watch`,
        expectedLocation: `${BASE}/?auth=error`,
      },
    ];

    for (let i = 0; i < duplicateCases.length; i += 1) {
      const { url, expectedLocation } = duplicateCases[i];
      // eslint-disable-next-line no-await-in-loop
      const res = await GET(new Request(url));
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(expectedLocation);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const cleared = res.headers.get('set-cookie') ?? '';
      expect(cleared).toContain('steamreveal_oauth_state=;');
      expect(cleared).toContain('HttpOnly');
      expect(cleared).toMatch(/SameSite=lax/i);
    }

    expect(verifySteamAssertion).not.toHaveBeenCalled();
    expect(isBotFriend).not.toHaveBeenCalled();
    expect(completeProvenLogin).not.toHaveBeenCalled();
  });

  it('redirects to next?auth=error when Steam rejects the assertion (gate untouched)', async () => {
    verifySteamAssertion.mockResolvedValue(null);

    const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${BASE}/pt/watch?auth=error`);
    expect(isBotFriend).not.toHaveBeenCalled();
    expect(completeProvenLogin).not.toHaveBeenCalled();
  });

  it('holds (never denies) a non-friend in the waiting room: pending sealed, no session, no writes', async () => {
    isBotFriend.mockResolvedValueOnce(false);

    const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(
      `${BASE}/pt/watch?login=waiting`,
    );
    // The verified identity is held for the waiting room — nothing else.
    expect(savePendingLogin).toHaveBeenCalledTimes(1);
    expect(savePendingLogin).toHaveBeenCalledWith(
      expect.anything(),
      STEAM,
      '/pt/watch',
    );
    expect(completeProvenLogin).not.toHaveBeenCalled();
    // Single-use nonce is consumed on the hold too.
    expect(res.headers.get('set-cookie')).toContain(
      'steamreveal_oauth_state=;',
    );
  });

  // ---------------------------------------------------------------------
  // Funnel mid-steps (017): callback_hit = proven return from Steam,
  // waiting_entered = held non-friend. Both non-fatal analytics writes.
  // ---------------------------------------------------------------------
  describe('funnel mid-step writes', () => {
    it('records callback_hit (only) on the immediate friend completion', async () => {
      const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

      expect(res.status).toBe(302);
      expect(recordLoginFunnelStep).toHaveBeenCalledTimes(1);
      expect(recordLoginFunnelStep).toHaveBeenCalledWith(
        expect.anything(),
        'login_callback_hit',
        'steamCallback',
      );
    });

    it('records callback_hit + waiting_entered on the non-friend hold, in order', async () => {
      isBotFriend.mockResolvedValueOnce(false);

      const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

      expect(res.headers.get('location')).toBe(
        `${BASE}/pt/watch?login=waiting`,
      );
      expect(recordLoginFunnelStep).toHaveBeenCalledTimes(2);
      expect(recordLoginFunnelStep).toHaveBeenNthCalledWith(
        1,
        expect.anything(),
        'login_callback_hit',
        'steamCallback',
      );
      expect(recordLoginFunnelStep).toHaveBeenNthCalledWith(
        2,
        expect.anything(),
        'login_waiting_entered',
        'steamCallback',
      );
      expect(completeProvenLogin).not.toHaveBeenCalled();
    });

    it('records callback_hit on the fail-closed UNKNOWN path (the user did come back)', async () => {
      isBotFriend.mockResolvedValueOnce(null);

      const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

      expect(res.headers.get('location')).toBe(`${BASE}/pt/watch?auth=error`);
      // Returned authenticated (assertion passed) but the gate couldn't
      // decide — counts as a return, never as a waiting entry.
      expect(recordLoginFunnelStep).toHaveBeenCalledTimes(1);
      expect(recordLoginFunnelStep).toHaveBeenCalledWith(
        expect.anything(),
        'login_callback_hit',
        'steamCallback',
      );
    });

    it('records nothing when the gates die before a proven identity (state mismatch, rejected assertion)', async () => {
      await GET(new Request(`${callbackUrl()}&state=wrong-nonce`));
      expect(recordLoginFunnelStep).not.toHaveBeenCalled();

      verifySteamAssertion.mockResolvedValueOnce(null);
      await GET(new Request(`${callbackUrl()}&state=${STATE}`));
      expect(recordLoginFunnelStep).not.toHaveBeenCalled();
    });

    it('awaits (never floats) the return signal on the misconfig early exit', async () => {
      // Next 14.2 kills floating promises with the serverless function, so
      // an un-awaited write on this path would silently drop exactly the
      // rows that diagnose a misconfigured gate. A deferred write proves
      // the 302 waits for it: the response must stay pending until the
      // write settles.
      let resolveHit!: () => void;
      recordLoginFunnelStep.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          resolveHit = resolve;
        }),
      );
      getSteamApiKey.mockReturnValueOnce(undefined);

      const resPromise = GET(new Request(`${callbackUrl()}&state=${STATE}`));
      let settled = false;
      resPromise.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );
      for (let i = 0; i < 10; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
      }
      expect(settled).toBe(false);

      resolveHit();
      const res = await resPromise;
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(`${BASE}/pt/watch?auth=error`);
      expect(recordLoginFunnelStep).toHaveBeenCalledWith(
        expect.anything(),
        'login_callback_hit',
        'steamCallback',
      );
    });

    it('passes one request cookie store to every write (funnel, pending, completion)', async () => {
      const requestStore = {
        get: (name: string) =>
          name === 'steamreveal_oauth_state' ? { value: STATE } : undefined,
        set: jest.fn(),
      };
      cookies.mockReturnValue(requestStore);
      isBotFriend.mockResolvedValueOnce(false);

      await GET(new Request(`${callbackUrl()}&state=${STATE}`));

      // The CTA cookie planted before the OpenID redirect must be readable
      // from the same store object on every write — never a copy.
      expect(recordLoginFunnelStep).toHaveBeenCalledWith(
        requestStore,
        'login_callback_hit',
        'steamCallback',
      );
      expect(savePendingLogin).toHaveBeenCalledWith(
        requestStore,
        STEAM,
        '/pt/watch',
      );
      expect(recordLoginFunnelStep).toHaveBeenCalledWith(
        requestStore,
        'login_waiting_entered',
        'steamCallback',
      );
    });
  });

  it('denies fail-closed when friendship is UNKNOWN (Steam API down/private list)', async () => {
    isBotFriend.mockResolvedValueOnce(null);

    const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${BASE}/pt/watch?auth=error`);
    expect(completeProvenLogin).not.toHaveBeenCalled();

    // Same fail-closed posture when the bounded check itself times out.
    withTimeoutMock.mockRejectedValueOnce(
      new Error('steamCallback: GetFriendList timed out'),
    );
    const timedOut = await GET(new Request(`${callbackUrl()}&state=${STATE}`));
    expect(timedOut.headers.get('location')).toBe(
      `${BASE}/pt/watch?auth=error`,
    );
    expect(completeProvenLogin).not.toHaveBeenCalled();
  });

  it('denies fail-closed when the gate is misconfigured (missing key or bad bot id)', async () => {
    getSteamApiKey.mockReturnValueOnce(undefined);

    const noKey = await GET(new Request(`${callbackUrl()}&state=${STATE}`));
    expect(noKey.headers.get('location')).toBe(`${BASE}/pt/watch?auth=error`);
    expect(isBotFriend).not.toHaveBeenCalled();
    expect(completeProvenLogin).not.toHaveBeenCalled();

    process.env.STEAM_BOT_STEAMID = 'not-a-steamid';
    const badBotId = await GET(new Request(`${callbackUrl()}&state=${STATE}`));
    expect(badBotId.headers.get('location')).toBe(
      `${BASE}/pt/watch?auth=error`,
    );
    expect(isBotFriend).not.toHaveBeenCalled();
  });

  it('denies login (no session) when the shared completion fails — the invariant is enforced here', async () => {
    completeProvenLogin.mockRejectedValueOnce(new Error('db down'));

    const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${BASE}/pt/watch?auth=error`);
  });

  it('redirects to next?auth=error when verification or completion blows up', async () => {
    verifySteamAssertion.mockRejectedValueOnce(new Error('socket hang up'));
    const first = await GET(new Request(`${callbackUrl()}&state=${STATE}`));
    expect(first.headers.get('location')).toBe(`${BASE}/pt/watch?auth=error`);

    verifySteamAssertion.mockResolvedValueOnce(STEAM);
    completeProvenLogin.mockRejectedValueOnce(new Error('db down'));
    const second = await GET(new Request(`${callbackUrl()}&state=${STATE}`));
    expect(second.headers.get('location')).toBe(`${BASE}/pt/watch?auth=error`);
  });

  it('falls back to / for hostile next params (no open redirect)', async () => {
    const res = await GET(
      new Request(
        `${CALLBACK}?openid.mode=id_res&next=https://evil.example/&state=${STATE}`,
      ),
    );

    // Success path still lands on the safe fallback — never the evil URL.
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${BASE}/`);
    // The raw destination rides into the shared completion (locale
    // resolution for a bare `/` happens there — asserted in
    // completeLogin.test.ts).
    expect(completeProvenLogin).toHaveBeenCalledWith(
      expect.anything(),
      STEAM,
      '/',
      'steamCallback',
    );

    verifySteamAssertion.mockResolvedValueOnce(null);
    const failed = await GET(
      new Request(
        `${CALLBACK}?openid.mode=id_res&next=//evil.example/&state=${STATE}`,
      ),
    );
    expect(failed.headers.get('location')).toBe(`${BASE}/?auth=error`);
  });

  it('rejects non-GET methods', async () => {
    const res = await GET(new Request(CALLBACK, { method: 'POST' }));
    expect(res.status).toBe(405);
  });

  it('returns 429 when rate limited (before any Steam I/O)', async () => {
    __testIsRateLimited.mockReturnValue(true);

    const res = await GET(new Request(`${callbackUrl()}&state=${STATE}`));

    expect(res.status).toBe(429);
    expect(verifySteamAssertion).not.toHaveBeenCalled();
    expect(isBotFriend).not.toHaveBeenCalled();
  });
});
