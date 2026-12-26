/**
 * Watch session cookie contract (Steam OpenID login) — leaf module with NO
 * runtime dependencies on purpose.
 *
 * `session.ts` imports iron-session (ESM-only), which cannot be statically
 * imported from Playwright specs. The e2e suite needs exactly two things
 * from the session layer — the cookie NAME and the payload SHAPE — so they
 * live here, importable from anywhere (app, bot-adjacent code, specs).
 */

export const WATCH_SESSION_COOKIE = 'steamreveal_watch_session';

/** 30 days, shared by the sealed session and its non-HttpOnly hint. */
export const WATCH_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * Non-HttpOnly presence hint. It carries no identity or privilege — only
 * "a session cookie probably exists" — so server layouts can stay static
 * while client islands choose between the logged-out and logged-in chrome
 * before the real session is resolved. The sealed cookie remains the only
 * authentication source.
 */
export const WATCH_SESSION_HINT_COOKIE = 'steamreveal_watch_session_hint';

/**
 * One-shot login-CSRF nonce cookie (see the login/callback routes).
 * Short-lived (minutes), cleared on every callback hit — success or fail.
 */
export const WATCH_OAUTH_STATE_COOKIE = 'steamreveal_oauth_state';

/** Shared cookie attributes for setting and clearing WATCH_OAUTH_STATE_COOKIE. */
export const oauthStateCookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
});

/**
 * Sealed payload: the verified SteamID64 plus an absolute expiry, tagged
 * with the cookie's kind (symmetric with PendingLoginData's tag — the two
 * cookies share SESSION_SECRET, so each validator enforces its own tag as
 * a strict allowlist).
 */
export interface WatchSessionData {
  kind: 'watch-session';
  steamId: string;
  expiresAt: number;
}

/**
 * Short-lived pending-login cookie (login-first flow): sealed right after
 * a successful OpenID assertion for a NOT-YET-friend, holding the verified
 * identity until the waiting room observes the bot friendship and
 * completes the login. Same seal as the session (iron-session +
 * SESSION_SECRET), much shorter life — see pendingLogin.ts.
 */
export const PENDING_LOGIN_COOKIE = 'steamreveal_pending_login';

/**
 * Pending-login payload: the OpenID-verified SteamID64, the validated
 * post-login destination (re-validated at completion — defense in depth),
 * and an absolute expiry. Carries NO privilege by itself: completion
 * re-proves the friendship server-side before sealing anything.
 *
 * The explicit `kind` tag is defense in depth against cross-cookie replay:
 * both cookies share SESSION_SECRET with near-identical shapes, so a
 * discriminator the validator REQUIRES (not merely carries) makes a
 * pending value structurally unsealable as a session even if the lib ever
 * stopped binding ciphertext to the cookie name. (The session side is
 * deliberately untouched: requiring a tag there would mass-logout every
 * sealed 30-day session on deploy.)
 */
export interface PendingLoginData {
  kind: 'pending-login';
  steamId: string;
  next: string;
  expiresAt: number;
}
