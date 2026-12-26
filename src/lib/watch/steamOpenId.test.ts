/**
 * @jest-environment node
 */

import {
  buildSteamLoginUrl,
  extractSteamIdFromClaimedId,
  isFreshResponseNonce,
  isSafeNextPath,
  STEAM_OPENID_ENDPOINT,
  verifySteamAssertion,
} from './steamOpenId';

const STEAM = '76561198000000001';
const CLAIMED = `https://steamcommunity.com/openid/id/${STEAM}`;

describe('buildSteamLoginUrl', () => {
  it('builds a complete checkid_setup URL with encoded return_to/realm', () => {
    const url = new URL(
      buildSteamLoginUrl({
        returnTo:
          'https://reveal.example/api/auth/steam/callback?next=/pt/watch',
        realm: 'https://reveal.example',
      }),
    );

    expect(`${url.origin}${url.pathname}`).toBe(STEAM_OPENID_ENDPOINT);
    expect(url.searchParams.get('openid.ns')).toBe(
      'http://specs.openid.net/auth/2.0',
    );
    expect(url.searchParams.get('openid.mode')).toBe('checkid_setup');
    expect(url.searchParams.get('openid.return_to')).toBe(
      'https://reveal.example/api/auth/steam/callback?next=/pt/watch',
    );
    expect(url.searchParams.get('openid.realm')).toBe('https://reveal.example');
    expect(url.searchParams.get('openid.identity')).toBe(
      'http://specs.openid.net/auth/2.0/identifier_select',
    );
    expect(url.searchParams.get('openid.claimed_id')).toBe(
      'http://specs.openid.net/auth/2.0/identifier_select',
    );
  });
});

describe('isSafeNextPath', () => {
  it.each([['/watch'], ['/pt/watch'], ['/'], ['/a/b?c=d']])(
    'accepts internal path %p',
    (value) => {
      expect(isSafeNextPath(value)).toBe(true);
    },
  );

  it.each([
    ['https://evil.example/'],
    ['//evil.example/'],
    ['/\\evil.example/'],
    ['/watch\nSet-Cookie: x=1'],
    ['/watch with space'],
    ['/watch\0null'],
    ['/watch#frag'],
    ['/watch@evil'],
    ['/watch:80'],
    [''],
    [null],
    [undefined],
    [42],
  ])('rejects %p', (value) => {
    expect(isSafeNextPath(value)).toBe(false);
  });
});

describe('isFreshResponseNonce', () => {
  const now = Date.parse('2026-06-01T12:00:00.000Z');
  const fresh = (offsetMs: number): string =>
    `${new Date(now + offsetMs).toISOString()}suffix`;

  it('accepts recent nonces', () => {
    expect(isFreshResponseNonce(fresh(0), now)).toBe(true);
    expect(isFreshResponseNonce(fresh(-9 * 60 * 1000), now)).toBe(true);
  });

  it('rejects missing, malformed, stale, and far-future nonces', () => {
    expect(isFreshResponseNonce(undefined, now)).toBe(false);
    expect(isFreshResponseNonce(null, now)).toBe(false);
    expect(isFreshResponseNonce('', now)).toBe(false);
    expect(isFreshResponseNonce('short', now)).toBe(false);
    expect(isFreshResponseNonce('not-a-timestamp-123456', now)).toBe(false);
    // Stale by 11 minutes (window is 10).
    expect(isFreshResponseNonce(fresh(-11 * 60 * 1000), now)).toBe(false);
    // A day old: the replay class this gate exists for.
    expect(isFreshResponseNonce(fresh(-24 * 60 * 60 * 1000), now)).toBe(false);
    // Far-future forgery attempt (beyond clock-skew tolerance).
    expect(isFreshResponseNonce(fresh(60 * 60 * 1000), now)).toBe(false);
  });

  it('rejects stale assertions before contacting Steam (no network spent)', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => 'is_valid:true',
    });
    try {
      await expect(
        verifySteamAssertion({
          'openid.ns': 'http://specs.openid.net/auth/2.0',
          'openid.mode': 'id_res',
          'openid.op_endpoint': STEAM_OPENID_ENDPOINT,
          'openid.claimed_id': CLAIMED,
          'openid.identity': CLAIMED,
          'openid.return_to':
            'https://reveal.example/api/auth/steam/callback?next=%2Fpt%2Fwatch&state=abc',
          'openid.assoc_handle': 'assoc-1',
          'openid.signed':
            'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
          'openid.response_nonce': `${new Date(
            Date.now() - 60 * 60 * 1000,
          ).toISOString()}old`,
          'openid.sig': 'sig-bytes',
        }),
      ).resolves.toBeNull();
      expect(global.fetch).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe('extractSteamIdFromClaimedId', () => {
  it('extracts the id from a well-formed claimed_id', () => {
    expect(extractSteamIdFromClaimedId(CLAIMED)).toBe(STEAM);
  });

  it.each([
    [''],
    ['nope'],
    [` ${CLAIMED}`],
    [`${CLAIMED} `],
    ['https://evil.example/openid/id/76561198000000001'],
    [`https://steamcommunity.com/openid/id/123`],
    [null],
    [undefined],
    [42],
  ])('rejects %p', (value) => {
    expect(extractSteamIdFromClaimedId(value)).toBeNull();
  });
});

describe('verifySteamAssertion', () => {
  const RETURN_TO =
    'https://reveal.example/api/auth/steam/callback?next=%2Fpt%2Fwatch&state=state-123';
  const EXPECTED = {
    origin: 'https://reveal.example',
    pathname: '/api/auth/steam/callback',
    state: 'state-123',
    next: '/pt/watch',
  };
  const REQUIRED_SIGNED =
    'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle';

  const makeAssertion = (overrides: Record<string, string | undefined> = {}) => {
    const base: Record<string, string> = {
      'openid.ns': 'http://specs.openid.net/auth/2.0',
      'openid.mode': 'id_res',
      'openid.op_endpoint': STEAM_OPENID_ENDPOINT,
      'openid.claimed_id': CLAIMED,
      'openid.identity': CLAIMED,
      'openid.return_to': RETURN_TO,
      'openid.response_nonce': `${new Date().toISOString()}unique-nonce`,
      'openid.assoc_handle': 'assoc-handle-1',
      'openid.signed': REQUIRED_SIGNED,
      'openid.sig': 'sig-bytes',
    };
    Object.keys(overrides).forEach((key) => {
      const value = overrides[key];
      if (value === undefined) {
        delete base[key];
      } else {
        base[key] = value;
      }
    });
    return base;
  };

  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('replays with check_authentication and returns the id on is_valid:true', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      text: async () => 'ns:http://specs.openid.net/auth/2.0\nis_valid:true\n',
    });

    await expect(
      verifySteamAssertion(makeAssertion(), EXPECTED),
    ).resolves.toBe(STEAM);

    const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe(STEAM_OPENID_ENDPOINT);
    expect(init.method).toBe('POST');
    const sent = new URLSearchParams(init.body as string);
    // Forwards what Steam sent, switching ONLY the mode.
    expect(sent.get('openid.mode')).toBe('check_authentication');
    expect(sent.get('openid.claimed_id')).toBe(CLAIMED);
    expect(sent.get('openid.sig')).toBe('sig-bytes');
  });

  it('accepts absent next in return_to when expected.next is normalized /', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      text: async () => 'is_valid:true\n',
    });

    await expect(
      verifySteamAssertion(
        makeAssertion({
          'openid.return_to':
            'https://reveal.example/api/auth/steam/callback?state=state-123',
        }),
        { ...EXPECTED, next: '/' },
      ),
    ).resolves.toBe(STEAM);
  });

  it('never forwards non-openid params to Steam (auth-only keys stay local)', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      text: async () => 'is_valid:true',
    });

    await verifySteamAssertion({
      ...makeAssertion(),
      next: '/pt/watch',
      state: 'abc',
    });

    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const sent = new URLSearchParams(init.body as string);
    expect(sent.has('next')).toBe(false);
    expect(sent.has('state')).toBe(false);
  });

  it('returns null on is_valid:false (forged or stale assertion)', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      text: async () => 'ns:http://specs.openid.net/auth/2.0\nis_valid:false\n',
    });

    await expect(
      verifySteamAssertion(makeAssertion(), EXPECTED),
    ).resolves.toBeNull();
  });

  it('returns null on non-2xx Steam response even if body contains is_valid:true', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'is_valid:true\n',
    });

    await expect(
      verifySteamAssertion(makeAssertion(), EXPECTED),
    ).resolves.toBeNull();
  });

  it('returns null without contacting Steam when protocol or identity fields are invalid', async () => {
    await expect(
      verifySteamAssertion({ 'openid.mode': 'id_res' }),
    ).resolves.toBeNull();
    await expect(
      verifySteamAssertion(makeAssertion({ 'openid.mode': 'cancel' })),
    ).resolves.toBeNull();
    await expect(
      verifySteamAssertion(
        makeAssertion({ 'openid.ns': 'http://specs.openid.net/auth/1.0' }),
      ),
    ).resolves.toBeNull();
    await expect(
      verifySteamAssertion(
        makeAssertion({
          'openid.op_endpoint': 'https://evil.example/openid/login',
        }),
      ),
    ).resolves.toBeNull();
    await expect(
      verifySteamAssertion(
        makeAssertion({ 'openid.claimed_id': 'https://evil.example/x' }),
      ),
    ).resolves.toBeNull();
    // identity !== claimed_id
    await expect(
      verifySteamAssertion(
        makeAssertion({
          'openid.identity':
            'https://steamcommunity.com/openid/id/76561198000000002',
        }),
      ),
    ).resolves.toBeNull();
    // whitespace-padded claimed_id / identity (no trim bypass)
    await expect(
      verifySteamAssertion(
        makeAssertion({
          'openid.claimed_id': ` ${CLAIMED} `,
          'openid.identity': ` ${CLAIMED} `,
        }),
      ),
    ).resolves.toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each([
    'op_endpoint',
    'claimed_id',
    'identity',
    'return_to',
    'response_nonce',
    'assoc_handle',
  ])(
    'rejects assertion when openid.signed omits required field %s',
    async (omitted) => {
      const signed = REQUIRED_SIGNED.split(',')
        .filter((field) => field !== omitted)
        .join(',');

      await expect(
        verifySteamAssertion(makeAssertion({ 'openid.signed': signed }), EXPECTED),
      ).resolves.toBeNull();
      expect(global.fetch).not.toHaveBeenCalled();
    },
  );

  it('rejects cross-RP return_to mismatches (origin, pathname, state, next) before contacting Steam', async () => {
    const cases = [
      // Cross-RP origin replay
      'https://other-rp.example/api/auth/steam/callback?next=%2Fpt%2Fwatch&state=state-123',
      // Wrong pathname
      'https://reveal.example/api/auth/steam/other?next=%2Fpt%2Fwatch&state=state-123',
      // Mismatched state
      'https://reveal.example/api/auth/steam/callback?next=%2Fpt%2Fwatch&state=wrong-state',
      // Missing state
      'https://reveal.example/api/auth/steam/callback?next=%2Fpt%2Fwatch',
      // Duplicate state inside return_to
      'https://reveal.example/api/auth/steam/callback?next=%2Fpt%2Fwatch&state=state-123&state=extra',
      // Mismatched next
      'https://reveal.example/api/auth/steam/callback?next=%2Fen%2Fwatch&state=state-123',
      // Unsafe next inside return_to
      'https://reveal.example/api/auth/steam/callback?next=https%3A%2F%2Fevil.example&state=state-123',
      // Malformed URL
      'not-a-valid-url',
    ];

    for (let i = 0; i < cases.length; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await expect(
        verifySteamAssertion(
          makeAssertion({ 'openid.return_to': cases[i] }),
          EXPECTED,
        ),
      ).resolves.toBeNull();
    }
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('rejects loudly on transport failure (caller redirects to error)', async () => {
    (global.fetch as jest.Mock).mockRejectedValue(new Error('socket hang up'));

    await expect(
      verifySteamAssertion(makeAssertion(), EXPECTED),
    ).rejects.toThrow(/verification unreachable/);
  });
});
