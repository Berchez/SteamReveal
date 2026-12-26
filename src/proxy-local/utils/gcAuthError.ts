import axios from 'axios';

export type GamersClubAuthCause =
  | 'missing_credentials'
  | 'session_expired'
  | 'cloudflare_challenge'
  | 'forbidden';

export type GamersClubAuthErrorInfo = {
  cause: GamersClubAuthCause;
  message: string;
};

export const describeAuthCause = (cause: GamersClubAuthCause): string => {
  switch (cause) {
    case 'missing_credentials':
      return 'GAMERSCLUB_SESSION_COOKIE or GAMERSCLUB_CF_CLEARANCE is missing — run `pnpm run gc:cookies` to configure them.';
    case 'session_expired':
      return 'GamersClub rejected the session cookie (gclubsess expired) — copy fresh cookies from DevTools and run `pnpm run gc:cookies`.';
    case 'cloudflare_challenge':
      return 'Cloudflare rejected the request (cf_clearance or GAMERSCLUB_USER_AGENT expired/desynced) — copy fresh cookies from DevTools and run `pnpm run gc:cookies` (with `--ua` if browser version changed).';
    default:
      return 'GamersClub returned HTTP 403 — refresh gclubsess + cf_clearance (and User-Agent if changed) via `pnpm run gc:cookies`.';
  }
};

export class GamersClubAuthError extends Error {
  readonly causeKind: GamersClubAuthCause;

  readonly statusCode = 403;

  constructor(causeKind: GamersClubAuthCause, message?: string) {
    super(message ?? describeAuthCause(causeKind));
    this.name = 'GamersClubAuthError';
    this.causeKind = causeKind;
  }
}

const getLowerHeader = (
  headers: unknown,
  targetKey: string,
): string | undefined => {
  if (!headers || typeof headers !== 'object') return undefined;
  const match = Object.entries(headers as Record<string, unknown>).find(
    ([key]) => key.toLowerCase() === targetKey,
  );
  if (!match) return undefined;
  const val = match[1];
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val.map(String).join(', ');
  return undefined;
};

/**
 * Classifies an Axios HTTP 403 error from GamersClub into its root auth cause:
 * - `cloudflare_challenge`: edge challenge (`cf-mitigated: challenge` or HTML interstitial)
 * - `session_expired`: GamersClub backend rejection (`x-env-gc` header or JSON 403)
 * - `forbidden`: ambiguous 403 without distinguishing headers/body
 * Returns `null` for non-403 statuses or non-Axios errors.
 */
export const classifyGamersClub403 = (
  error: unknown,
): GamersClubAuthCause | null => {
  if (!axios.isAxiosError(error)) return null;
  const { response } = error;
  if (!response || response.status !== 403) return null;

  const cfMitigated = getLowerHeader(response.headers, 'cf-mitigated') ?? '';
  const body = typeof response.data === 'string' ? response.data : '';
  if (
    /challenge/i.test(cfMitigated) ||
    /just a moment|cf-challenge|challenge-platform/i.test(body)
  ) {
    return 'cloudflare_challenge';
  }

  const xEnvGc = getLowerHeader(response.headers, 'x-env-gc');
  const contentType = getLowerHeader(response.headers, 'content-type') ?? '';
  if (xEnvGc || /application\/json/i.test(contentType)) {
    return 'session_expired';
  }

  return 'forbidden';
};
