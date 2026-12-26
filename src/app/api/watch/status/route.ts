import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { errorResponse } from '@/lib/apiError';
import logRouteError from '@/lib/logRouteError';
import { sanitizeError } from '@/lib/sanitizeError';
import { createRateLimiter, getRequestIp } from '@/lib/rateLimit';
import { getAccount, getWatchStatus } from '@/lib/analytics/db';
import {
  resolveConfirmLinkState,
  type ConfirmLinkState,
} from '@/lib/watch/confirmLinkState';
import { resolveWatchSession } from '@/lib/watch/session';

export const runtime = 'nodejs';

export const revalidate = 0;

// Read-only polling endpoint by design (the frontend polls this after
// POST /api/auth/signup until the watch flips to active), so the cap is
// looser than the write route's: 30/min supports ~2s-interval polling for
// a few minutes without throttling legitimate use, while still bounding a
// single IP. One indexed PK lookup per hit — cheap by construction.
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 30;
const statusRateLimiter = createRateLimiter(
  RATE_LIMIT_WINDOW_MS,
  RATE_LIMIT_MAX,
);

const STATUS_RESPONSE_HEADERS = {
  'Cache-Control': 'private, no-store',
  Vary: 'Cookie',
};

const withStatusHeaders = (response: NextResponse): NextResponse => {
  response.headers.set('Cache-Control', STATUS_RESPONSE_HEADERS['Cache-Control']);
  response.headers.set('Vary', STATUS_RESPONSE_HEADERS.Vary);
  return response;
};

/**
 * Confirm-link state for the resend UI, read from the signup account row.
 * The rule itself lives in @/lib/watch/confirmLinkState (shared with the
 * SiteNav SSR seed); this wrapper only adds the read + the failure
 * policy. Display-only: a transient read failure degrades to
 * {false, false} (logged loudly) instead of 500ing the polling loop
 * over garnish.
 */

const readConfirmState = async (
  steamId: string,
): Promise<ConfirmLinkState> => {
  const none: ConfirmLinkState = {
    confirmExpired: false,
    confirmLinkSent: false,
  };
  try {
    return resolveConfirmLinkState(await getAccount(steamId));
  } catch (error) {
    // steamId is public data (searchable on the site), safe to log.
    logRouteError('watchStatus:confirmExpired', sanitizeError(error), {
      steamId,
    });
    return none;
  }
};

/**
 * Returns the current watch state for the LOGGED-IN profile — exclusively
 * one of 'pending' | 'active' | 'none' ('none' covers never-requested AND
 * opted-out/deactivated: both mean "no watch", and the distinction is
 * internal state the API deliberately does not expose).
 *
 * Plus `confirmExpired` (link died unclicked → drives the resend UI)
 * and `confirmLinkSent` (a generation exists, live or expired → drives
 * the "check your chat" hint instead of the invite hint). Both true only
 * on real account state — missing rows and confirmed accounts read
 * {false, false}. Corrupt clocks (unparseable expiry) read {false, false}
 * when no token hash is present, or {false, true} when a token hash
 * exists (link was issued but expiry is corrupted — fail-closed on
 * expiry, link-sent detected from token presence). Display-only like the
 * confirm route's locale read: a transient failure degrades to false
 * (logged loudly) instead of 500ing the polling loop over garnish.
 *
 * Self-scoped: identity comes EXCLUSIVELY from the Steam OpenID session —
 * the old `?steamId=` parameter is gone entirely (a present-but-ignored
 * id would be a third-party lookup footgun, so its presence is a 400).
 * Unauthenticated callers get 401.
 *
 * Strictly read-only: no state mutation (the only DAL calls are
 * getWatchStatus + getAccount). Used by the frontend polling loop after a
 * watch request.
 */
export async function GET(req: Request) {
  // App Router only routes GET here; kept as defense-in-depth (and so unit
  // tests can invoke GET() directly with other methods).
  if (req.method !== 'GET') {
    return withStatusHeaders(
      errorResponse('Method not allowed.', 405, 'METHOD_NOT_ALLOWED'),
    );
  }

  if (statusRateLimiter.isRateLimited(getRequestIp(req))) {
    return withStatusHeaders(
      errorResponse('Too many requests.', 429, 'RATE_LIMITED'),
    );
  }

  if (new URL(req.url).searchParams.has('steamId')) {
    return withStatusHeaders(
      errorResponse(
        'Invalid request: steamId comes from the login session, not the query string.',
        400,
        'INVALID_REQUEST',
      ),
    );
  }

  const session = await resolveWatchSession(cookies());
  if (session.status === 'error') {
    logRouteError('watchStatus', sanitizeError(session.error));
    return withStatusHeaders(
      errorResponse(
        'Internal server error while reading watch status.',
        500,
        'INTERNAL_ERROR',
      ),
    );
  }
  if (session.status === 'unauthenticated') {
    return withStatusHeaders(
      errorResponse('Login required.', 401, 'UNAUTHENTICATED'),
    );
  }
  const { steamId } = session;

  try {
    const status = await getWatchStatus(steamId);
    const confirmState =
      status === 'pending'
        ? await readConfirmState(steamId)
        : { confirmExpired: false, confirmLinkSent: false };
    return NextResponse.json(
      {
        steamId,
        status: status ?? 'none',
        ...confirmState,
      },
      { status: 200, headers: STATUS_RESPONSE_HEADERS },
    );
  } catch (error) {
    // steamId is public data (searchable on the site), safe to log.
    logRouteError('watchStatus', sanitizeError(error), { steamId });
    return withStatusHeaders(
      errorResponse(
        'Internal server error while reading watch status.',
        500,
        'INTERNAL_ERROR',
      ),
    );
  }
}
