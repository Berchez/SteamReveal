/**
 * Steam OpenID 2.0 (login) — pure fetch, no new dependencies.
 *
 * Flow: login route 302s the browser to the endpoint below (checkid_setup
 * with identifier_select); Steam authenticates the user and GETs our
 * callback with a signed assertion; the callback POSTs the assertion back
 * with mode=check_authentication (direct verification) and trusts the
 * claimed_id ONLY when the endpoint answers `is_valid:true`.
 *
 * Never trust `openid.claimed_id` (or any assertion field) before that
 * verification — it arrives via the user's browser and is forgeable.
 */

import timingSafeEqualStrings from '@/lib/timingSafeEqualStrings';

export const STEAM_OPENID_ENDPOINT = 'https://steamcommunity.com/openid/login';

/**
 * Internal-redirect guard for the auth flow (`next` param + callback
 * target). Explicit allowlist (never a blocklist): single-slash paths of
 * unreserved/punctuation characters only. This rejects absolute URLs,
 * protocol-relative `//evil`, backslashes, whitespace/control bytes
 * (header splitting, parser differentials) and `#`/`@`/`:` (fragment /
 * userinfo / scheme confusion) by construction rather than one by one.
 * Belt over suspenders: every redirect is additionally built as
 * `${origin}${next}` by string concatenation, never `new URL(next, base)`,
 * so a hostile `next` could never become a host even if this check were
 * bypassed.
 */
export const isSafeNextPath = (value: unknown): value is string =>
  typeof value === 'string' && /^\/(?!\/)[\w\-./~%?&=]*$/.test(value);

const OPENID_NS = 'http://specs.openid.net/auth/2.0';
const OPENID_IDENTIFIER_SELECT =
  'http://specs.openid.net/auth/2.0/identifier_select';

const CLAIMED_ID_RE =
  /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;

const REQUIRED_SIGNED_FIELDS = [
  'op_endpoint',
  'claimed_id',
  'identity',
  'return_to',
  'response_nonce',
  'assoc_handle',
] as const;

export interface ExpectedSteamReturnTo {
  origin: string;
  pathname: string;
  state: string;
  next: string;
}

/**
 * Freshness window for `openid.response_nonce` (login-replay defense in
 * depth). The single-use `state` cookie already binds each callback URL to
 * the browser that started the login (replay elsewhere fails closed), and
 * a spec-compliant OP invalidates nonces after first use — this check
 * covers the residual case (stale captured URL + OP that never expires
 * nonces) by rejecting assertions older than the window, without any
 * server-side nonce store to operate. Generous on purpose: Steam and our
 * clock may skew by minutes; beyond the window the user just logs in
 * again (safe retry, no lockout).
 */
export const RESPONSE_NONCE_MAX_AGE_MS = 10 * 60 * 1000;

export const isFreshResponseNonce = (
  nonce: unknown,
  nowMs: number = Date.now(),
): boolean => {
  if (typeof nonce !== 'string') return false;
  // Leading UTC timestamp, with or without fractional seconds (Steam sends
  // none; JS ISOs have them) — anything else is malformed on sight.
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)/.exec(nonce);
  if (match === null) return false;
  const issuedMs = Date.parse(match[1]);
  if (!Number.isFinite(issuedMs)) return false;
  const ageMs = nowMs - issuedMs;
  // Future-dated (clock skew the other way) counts as fresh only within
  // the same tolerance — never accept a nonce from far ahead.
  return ageMs >= -RESPONSE_NONCE_MAX_AGE_MS && ageMs <= RESPONSE_NONCE_MAX_AGE_MS;
};

export interface SteamLoginUrlOptions {
  /** Absolute callback URL Steam returns the user to. */
  returnTo: string;
  /** Site root (scheme + host); must match return_to's origin. */
  realm: string;
}

/** Authorization URL the login route redirects to. Never throws. */
export const buildSteamLoginUrl = ({
  returnTo,
  realm,
}: SteamLoginUrlOptions): string => {
  const params = new URLSearchParams({
    'openid.ns': OPENID_NS,
    'openid.mode': 'checkid_setup',
    'openid.return_to': returnTo,
    'openid.realm': realm,
    'openid.identity': OPENID_IDENTIFIER_SELECT,
    'openid.claimed_id': OPENID_IDENTIFIER_SELECT,
  });
  return `${STEAM_OPENID_ENDPOINT}?${params.toString()}`;
};

/** SteamID64 from a verified claimed_id, or null for anything else. */
export const extractSteamIdFromClaimedId = (
  claimedId: unknown,
): string | null => {
  if (typeof claimedId !== 'string') return null;
  const match = CLAIMED_ID_RE.exec(claimedId);
  return match ? match[1] : null;
};

const isExpectedReturnTo = (
  rawReturnTo: string,
  expected: ExpectedSteamReturnTo,
): boolean => {
  let returnToUrl: URL;
  try {
    returnToUrl = new URL(rawReturnTo);
  } catch {
    return false;
  }
  if (returnToUrl.origin !== expected.origin) return false;
  if (returnToUrl.pathname !== expected.pathname) return false;
  const states = returnToUrl.searchParams.getAll('state');
  if (
    states.length !== 1 ||
    !timingSafeEqualStrings(states[0], expected.state)
  ) {
    return false;
  }
  const nextValues = returnToUrl.searchParams.getAll('next');
  if (nextValues.length > 1) return false;
  const rawNext = nextValues[0];
  if (rawNext !== undefined && !isSafeNextPath(rawNext)) return false;
  const normalizedNext = rawNext ?? '/';
  return normalizedNext === expected.next;
};

/**
 * Direct-verification of a callback assertion: validates OpenID 2.0
 * protocol fields, required signed parameters, optional return_to binding
 * (prevents cross-RP assertion replay), and nonce freshness, then replays
 * the received openid.* params with mode=check_authentication and returns
 * the verified SteamID64 — or null when any check fails or Steam says
 * is_valid:false. Rejects on transport failure (callers log and redirect
 * to the error state).
 */
export const verifySteamAssertion = async (
  received: Record<string, string>,
  expected?: ExpectedSteamReturnTo,
  endpoint: string = STEAM_OPENID_ENDPOINT,
): Promise<string | null> => {
  // Fail fast without contacting Steam: validate OpenID 2.0 protocol
  // envelope, exact identity match, required signed fields, return_to
  // binding, and nonce freshness before spending a network roundtrip.
  if (received['openid.mode'] !== 'id_res') return null;
  if (received['openid.ns'] !== OPENID_NS) return null;
  if (received['openid.op_endpoint'] !== STEAM_OPENID_ENDPOINT) return null;
  if (
    typeof received['openid.sig'] !== 'string' ||
    received['openid.sig'] === ''
  ) {
    return null;
  }
  if (
    typeof received['openid.assoc_handle'] !== 'string' ||
    received['openid.assoc_handle'] === ''
  ) {
    return null;
  }
  const claimedId = received['openid.claimed_id'];
  const identity = received['openid.identity'];
  if (
    typeof claimedId !== 'string' ||
    typeof identity !== 'string' ||
    claimedId !== identity
  ) {
    return null;
  }
  const steamId = extractSteamIdFromClaimedId(claimedId);
  if (steamId === null) return null;

  const rawSigned = received['openid.signed'];
  if (typeof rawSigned !== 'string' || rawSigned === '') return null;
  const signedFields = new Set(rawSigned.split(','));
  if (!REQUIRED_SIGNED_FIELDS.every((field) => signedFields.has(field))) {
    return null;
  }

  const rawReturnTo = received['openid.return_to'];
  if (typeof rawReturnTo !== 'string' || rawReturnTo === '') return null;
  if (expected !== undefined && !isExpectedReturnTo(rawReturnTo, expected)) {
    return null;
  }

  if (!isFreshResponseNonce(received['openid.response_nonce'])) return null;

  const body = new URLSearchParams();
  Object.keys(received).forEach((key) => {
    if (key.startsWith('openid.')) body.append(key, received[key]);
  });
  body.set('openid.mode', 'check_authentication');

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    throw new Error(
      `Steam OpenID verification unreachable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (!res.ok) return null;
  const text = await res.text();
  if (!/^is_valid:true\s*$/m.test(text)) return null;
  return steamId;
};
