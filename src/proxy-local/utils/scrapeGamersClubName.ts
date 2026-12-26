import axios from 'axios';
import * as cheerio from 'cheerio';
import getErrorMessage from './getErrorMessage';
import withRetry from './withRetry';
import {
  getCachedGcName,
  isGcNameEntryStale,
  setCachedGcName,
  type CacheEntry,
} from './gcNameCache';
import {
  DEFAULT_GAMERSCLUB_USER_AGENT,
  getGamersClubCredentials,
} from './gcCredentials';
import {
  GamersClubAuthError,
  classifyGamersClub403,
  describeAuthCause,
  type GamersClubAuthErrorInfo,
} from './gcAuthError';

const BASE_URL = 'https://gamersclub.com.br';

export { DEFAULT_GAMERSCLUB_USER_AGENT };

const resolveAuthContext = (): { cookie: string; userAgent: string } => {
  const { sessionCookie, cfClearance, userAgent } = getGamersClubCredentials();
  if (!sessionCookie) {
    throw new GamersClubAuthError(
      'missing_credentials',
      'GAMERSCLUB_SESSION_COOKIE environment variable is not set',
    );
  }
  if (!cfClearance) {
    throw new GamersClubAuthError(
      'missing_credentials',
      'GAMERSCLUB_CF_CLEARANCE environment variable is not set (Cloudflare challenges every request without it)',
    );
  }
  return {
    cookie: `gclubsess=${sessionCookie}; cf_clearance=${cfClearance}`,
    userAgent,
  };
};

const rethrowIfAuthError = (error: unknown): never => {
  if (error instanceof GamersClubAuthError) throw error;
  const cause = classifyGamersClub403(error);
  if (cause) {
    throw new GamersClubAuthError(cause, describeAuthCause(cause));
  }
  throw error;
};

/**
 * Decides whether a failed request is worth retrying.
 * - 429 / 5xx: transient, upstream is overloaded or hiccuping -> retry.
 * - No response at all (timeout, network error, DNS failure): also
 *   transient -> retry.
 * - Any other 4xx (401/403/404/...): a definitive rejection that a retry
 *   won't fix (bad cookie, endpoint doesn't exist, etc) -> don't waste
 *   attempts and time on it.
 */
const isRetryableAxiosError = (err: unknown): boolean => {
  if (!axios.isAxiosError(err)) return true;
  const status = err.response?.status;
  if (status === undefined) return true;
  return status === 429 || status >= 500;
};

/**
 * Outcome of resolvePlayerUrl, explicit about *why* there's no URL — this
 * matters for caching. Only 'not_found' is a confirmed, GamersClub-told-us
 * outcome; 'unknown' means we genuinely couldn't tell (unexpected status
 * that slipped past validateStatus) and must NOT be cached as a miss.
 */
type PlayerLookupResult =
  | { status: 'found'; url: string }
  | { status: 'not_found' }
  | { status: 'unknown' };

/**
 * Resolves the GamersClub player page URL for a given Steam ID.
 * The /buscar endpoint responds with a 307 redirect to /player/{id}.
 *
 * `validateStatus` is set to also accept 307 as a "valid" response instead
 * of the axios default (2xx only). A 307 here is the expected "player
 * found" outcome for this endpoint, not an error condition — letting axios
 * throw for it would make withRetry treat a successful search as a failure
 * (retrying it pointlessly) and would prevent reportSuccess() from ever
 * firing for the common case, since it only runs on the non-throwing path.
 */
const resolvePlayerUrl = async (
  steamId: string,
  cookie: string,
  userAgent: string,
): Promise<PlayerLookupResult> => {
  const steamProfileUrl = `https://steamcommunity.com/profiles/${steamId}/`;
  const searchUrl = `${BASE_URL}/buscar?busca=${encodeURIComponent(steamProfileUrl)}`;

  console.debug(`[GamersClub] Searching player at ${searchUrl}`);

  const response = await withRetry(
    () =>
      axios.get(searchUrl, {
        maxRedirects: 0,
        timeout: 10000,
        headers: {
          'User-Agent': userAgent,
          Cookie: cookie,
        },
        validateStatus: (status) =>
          (status >= 200 && status < 300) || status === 307,
      }),
    { shouldRetry: isRetryableAxiosError },
  );

  const { status } = response;
  const location = response.headers?.location;

  console.debug(
    `[GamersClub] Search response status: ${status}, Location: ${location}`,
  );

  if (status === 307 && location) {
    const url = location.startsWith('http')
      ? location
      : `${BASE_URL}${location}`;
    return { status: 'found', url };
  }

  if (status >= 200 && status < 300) {
    // A 2xx response here means no redirect happened — GamersClub itself
    // is telling us there's no player for this Steam ID. This is the ONLY
    // branch that represents a confirmed "not found", safe to cache.
    return { status: 'not_found' };
  }

  // Shouldn't normally happen given validateStatus above, but guards
  // against an unexpected status slipping through. Deliberately NOT
  // treated as 'not_found' — we don't actually know that here.
  console.warn(
    `GamersClub: Unexpected response status ${status} for Steam ID ${steamId}.`,
  );
  return { status: 'unknown' };
};

/**
 * Extracts the player's public name from the profile page HTML.
 * Looking for: <h6 class="gc-list-title">Nome</h6> followed by <p class="gc-list-text">...</p>
 * Note: 'Nome' is the actual Portuguese label rendered in GamersClub's HTML, not a
 * leftover comment — it can't be translated without breaking the scraper.
 */
const extractNameFromProfile = (html: string): string | null => {
  const $profile = cheerio.load(html);
  let name: string | null = null;

  $profile('.gc-list-item').each((_, element) => {
    const title = $profile(element).find('.gc-list-title').text().trim();
    if (title === 'Nome') {
      name = $profile(element).find('.gc-list-text').text().trim();
      return false; // Stop iterating once the name field is found
    }
    return true;
  });

  return name;
};

/**
 * The profile page shows match counters in "history cards" of the form
 * `<p class="gc-card-history-text">1419 <span>Partidas</span></p>` — one card per
 * Lobby/season/mode. The same player can have several such cards (e.g. a CS:GO
 * lobby and a separate CS2 lobby), so the total match history is the SUM across
 * all matching cards — NOT the largest one. The label is the text right after
 * the number (pt: "Partidas", en: "Matches"), so we match on that. Best-effort:
 * returns the summed counter or null if no card matches — so a markup change
 * simply turns the signal off without breaking the scrape or the report.
 */
// Matches the counter label as a whole word (pt: "Partida"/"Partidas",
// en: "Match"/"Matches"), so a string like "próxima partida" or "partidas
// perdidas" (a label, not a total) doesn't count as an activity counter.
const ACTIVITY_COUNTER_LABEL_REGEX = /\b(partidas?|matches?)\b/i;

const normalizeNumber = (input: string): number | null => {
  // DEPENDS on the page coming back in pt-BR: the request pins
  // `Accept-Language: pt-BR,pt;q=0.9,...` (see the proxy call below), so
  // GamersClub renders pt-BR thousands separators as dots ("2.500"). If that
  // header ever changes to a locale that uses commas for thousands (e.g.
  // en-US "1,250"), this pt-BR parse would mis-read "1,250" as 1.25 — keep the
  // header and this parser in sync. Strip anything non-numeric except . and ,
  // first (also drops the trailing unit like "Partidas"/"Matches").
  const cleaned = input.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return null;

  const normalized = cleaned.replace(/\./g, '').replace(',', '.');
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
};

const extractActivityFromProfile = (html: string): number | null => {
  const $profile = cheerio.load(html);
  let totalActivity: number | null = null;
  let anyMatch = false;

  $profile('.gc-card-history-text').each((_, element) => {
    const text = $profile(element).text().trim();
    if (!ACTIVITY_COUNTER_LABEL_REGEX.test(text)) return;

    const value = normalizeNumber(text);
    if (value === null) return;

    anyMatch = true;
    totalActivity = (totalActivity ?? 0) + value;
  });

  return anyMatch && totalActivity !== null ? totalActivity : null;
};

// GamersClub renders a prominent alert on a punished profile page with the
// text "MEMBRO BANIDO NA GAMERS CLUB" (pt) / "MEMBER BANNED AT GAMERS CLUB"
// (en) — the language depends on the Accept-Language header sent in the
// request. We treat that alert as the authoritative signal that the account
// is banned on the platform. Note: detecting bans via the page <title> is NOT
// reliable — GamersClub prefixes the title with the player's nickname, so a
// player literally nicknamed "Punishment" would be a false positive.

/**
 * Extracts whether the profile page indicates a punishment (block/suspension)
 * from its HTML. Looks for the "BANIDO/BANNED" alert rendered only on
 * punished/banned profiles (locale-independent), and surfaces its reason when
 * present.
 */
const extractBanStatus = (
  html: string,
): { banned: boolean; banReason: string | null } => {
  const $profile = cheerio.load(html);
  // Risk: if GamersClub ever puts another `strong.alert-color` before the ban
  // alert (promo banner, maintenance note), .first() would silently miss the
  // real ban. The current tests cover this selector; revisit if the page shape
  // changes. Hard to make more specific without a stable surrounding marker.
  const alert = $profile('strong.alert-color').first();
  const alertText = alert.text().trim();

  const isBannedMarker = /banid|banned/i.test(alertText);
  if (!isBannedMarker) {
    return { banned: false, banReason: null };
  }

  // Scope the reason to the same alert container as the "BANIDO" marker so a
  // page with multiple `.alert-danger` blocks can't pull the wrong reason,
  // which would feed a wrong cheat/smurf classification.
  const reason = alert
    .closest('.alert-danger')
    .find('span.primary-color')
    .first()
    .text()
    .trim();

  return {
    banned: true,
    banReason: reason || alertText,
  };
};

/**
 * True only for a cache entry that is a CONFIRMED miss: GamersClub itself
 * said "no player for this Steam ID".
 *
 * An unconfirmed null (a failed scrape frozen in the cache by an older
 * build, or a lookup that never ran) is NOT a miss — reporting it as one
 * would tell the caller "this player has no GamersClub profile" when the
 * truth is "we don't know", and that answer gets cached for days upstream.
 */
const isConfirmedMiss = (entry: CacheEntry | null): boolean =>
  entry !== null && entry.name === null && entry.confirmed === true;

export type GamersClubProfile = {
  name: string | null;
  banned: boolean;
  banReason: string | null;
  /**
   * Number of matches/sessions the player has on GamersClub, scraped from the
   * profile page. Best-effort: null when no recognizable activity counter is
   * present (or the scrape fails). Used to discount the cheater probability for
   * players active on this invasive-anti-cheat platform.
   */
  sessions: number | null;
  authError?: GamersClubAuthErrorInfo;
  liveScraped?: boolean;
};

/**
 * Fetches the GamersClub profile page and extracts the public name plus the
 * punishment/ban status. Never uses the name cache here — the cheater-report
 * ban check must always reflect the current profile rather than a possibly
 * stale cached name, so this always does a fresh scrape.
 */
const scrapeGamersClubProfile = async (
  steamId: string,
): Promise<GamersClubProfile | null> => {
  if (!steamId) return null;

  const { cookie, userAgent } = resolveAuthContext();
  let lookup: PlayerLookupResult;
  try {
    lookup = await resolvePlayerUrl(steamId, cookie, userAgent);
  } catch (error) {
    return rethrowIfAuthError(error);
  }

  if (lookup.status === 'not_found') {
    // Confirmed by GamersClub itself that this Steam ID has no profile.
    // Cache the miss so we don't re-scrape it within the TTL — and mark it
    // as CONFIRMED so it can be reported as a real miss upstream.
    setCachedGcName(steamId, null, true);
    return { name: null, banned: false, banReason: null, sessions: null };
  }

  if (lookup.status === 'unknown') {
    // We couldn't determine the outcome — return null for this call but
    // deliberately don't cache it, so the next lookup gets a fresh try.
    return null;
  }

  const { url: playerUrl } = lookup;

  console.debug(`[GamersClub] Fetching profile from ${playerUrl}`);

  let profileResponse;
  try {
    profileResponse = await withRetry(
      () =>
        axios.get(playerUrl, {
          timeout: 60000,
          headers: {
            'User-Agent': userAgent,
            Accept:
              'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
            Cookie: cookie,
          },
        }),
      { shouldRetry: isRetryableAxiosError },
    );
  } catch (error) {
    return rethrowIfAuthError(error);
  }

  console.debug(
    `[GamersClub] Profile page status: ${profileResponse.status}`,
  );

  const html = profileResponse.data as string;
  const name = extractNameFromProfile(html);
  const { banned, banReason } = extractBanStatus(html);
  const sessions = extractActivityFromProfile(html);

  // The profile page loaded fine but the expected "Nome" field wasn't found.
  // This is ambiguous — could be a genuinely empty field, or GamersClub
  // having changed their HTML structure — so it's NOT cached, to avoid
  // baking a scraper breakage into a 90-day "miss".
  if (name) {
    setCachedGcName(steamId, name);
  }

  return { name, banned, banReason, sessions };
};

/**
 * A 403 from GamersClub is, in practice, always the Cloudflare edge
 * ("Just a moment...") rejecting the request — the app itself answers 307
 * (found), 2xx (not found) or 429/5xx, never a bare 403 for valid cookies.
 * Since cf_clearance is bound to the IP + exact UA that solved the
 * challenge and also expires, a 403 almost certainly means the clearance
 * and the UA drifted apart (or the clearance died) — say so directly
 * instead of logging a bare status code.
 */
const describeScrapeError = (error: unknown): string => {
  if (error instanceof GamersClubAuthError) {
    return `[${error.causeKind}] ${error.message}`;
  }
  const cause = classifyGamersClub403(error);
  if (cause) {
    return `[${cause}] ${describeAuthCause(cause)}`;
  }
  return getErrorMessage(error);
};

const toAuthErrorInfo = (
  error: unknown,
): GamersClubAuthErrorInfo | undefined => {
  if (error instanceof GamersClubAuthError) {
    return { cause: error.causeKind, message: error.message };
  }
  const cause = classifyGamersClub403(error);
  if (cause) {
    return { cause, message: describeAuthCause(cause) };
  }
  return undefined;
};

/**
 * Name lookup that also says whether a null result is a CONFIRMED miss.
 *
 * The distinction is required by the Vercel route's 3-day cache: a
 * confirmed miss (GamersClub returned 2xx with no player) is safe to cache;
 * a null caused by `allowScrape=false`, a timeout, a missing cookie, or a
 * parser break is not, otherwise one transient failure would pin the card
 * to "no GC profile" for days.
 */
export type GamersClubNameResult = {
  name: string | null;
  notFound: boolean;
  authError?: GamersClubAuthErrorInfo;
  liveScraped?: boolean;
};

/**
 * Fetches and scrapes the public name from a GamersClub profile.
 * @param steamId - The Steam ID (can be in any format)
 * @param allowScrape - Whether to perform a fresh scrape if not in cache
 * @returns The player's public name or null if not found
 */
const scrapeGamersClubNameWithStatus = async (
  steamId: string,
  allowScrape = true,
): Promise<GamersClubNameResult> => {
  const cached = getCachedGcName(steamId);
  // A cached entry past its freshness window is still a valid hit, but it is
  // re-scraped here whenever scraping is allowed — the refresh is a local
  // proxy call (free), while the Vercel route keeps its own 3-day cache in
  // front, so this costs at most one GamersClub request per player per
  // window (30 days for a name, 7 for a miss, immediately for an entry that
  // was never confirmed).
  const stale = cached !== null && isGcNameEntryStale(cached);
  if (cached && (!stale || !allowScrape)) {
    console.debug(
      `[GamersClub] Cache hit for Steam ID ${steamId}: ${cached.name ?? '(not found)'}`,
    );
    return { name: cached.name, notFound: isConfirmedMiss(cached) };
  }

  if (!allowScrape) {
    console.debug(
      `[GamersClub] Cache miss for Steam ID ${steamId} and scraping is disabled.`,
    );
    return { name: null, notFound: false };
  }

  try {
    const profile = await scrapeGamersClubProfile(steamId);
    if (!profile) {
      // A refresh that couldn't be completed must not throw away the last
      // known good answer — keep serving the stale entry instead of
      // pretending the player has no GamersClub profile.
      if (cached) {
        return { name: cached.name, notFound: isConfirmedMiss(cached) };
      }
      return { name: null, notFound: false };
    }
    if (profile.name !== null) {
      return { name: profile.name, notFound: false, liveScraped: true };
    }

    // A null profile name is only a confirmed miss when the scrape wrote a
    // confirmed null cache entry. The parser-miss branch deliberately writes
    // nothing, so checking the cache here keeps this status honest without
    // widening GamersClubProfile (the ban flow only needs name/ban fields).
    const refreshed = getCachedGcName(steamId);
    return {
      name: null,
      notFound: isConfirmedMiss(refreshed),
      liveScraped: true,
    };
  } catch (error) {
    // Network errors, timeouts, missing cookie, non-retryable 4xx, etc.
    // None of these are a confirmed outcome, so nothing gets cached here.
    console.error(
      `GamersClub scraping error for Steam ID ${steamId}:`,
      describeScrapeError(error),
    );
    const authError = toAuthErrorInfo(error);
    if (cached) {
      return {
        name: cached.name,
        notFound: isConfirmedMiss(cached),
        ...(authError ? { authError } : {}),
      };
    }
    return {
      name: null,
      notFound: false,
      ...(authError ? { authError } : {}),
    };
  }
};

const scrapeGamersClubName = async (
  steamId: string,
  allowScrape = true,
): Promise<string | null> => {
  const result = await scrapeGamersClubNameWithStatus(steamId, allowScrape);
  return result.name;
};

/**
 * Checks whether a Steam ID is banned/punished on GamersClub. Always does a
 * fresh scrape (never reuses the cached name) so the result reflects the
 * current profile. Best-effort: on any error it resolves to "not banned"
 * rather than throwing, so the caller's analysis never breaks. Auth failures
 * (HTTP 403 / missing credentials) attach `authError` so the HTTP proxy can
 * respond with HTTP 403 and fire operator alerts.
 */
const scrapeGamersClubBan = async (
  steamId: string,
): Promise<GamersClubProfile> => {
  try {
    const profile = await scrapeGamersClubProfile(steamId);
    if (!profile) {
      return { name: null, banned: false, banReason: null, sessions: null };
    }
    return { ...profile, liveScraped: true };
  } catch (error) {
    console.error(
      `GamersClub ban scraping error for Steam ID ${steamId}:`,
      describeScrapeError(error),
    );
    const authError = toAuthErrorInfo(error);
    return {
      name: null,
      banned: false,
      banReason: null,
      sessions: null,
      ...(authError ? { authError } : {}),
    };
  }
};

export {
  scrapeGamersClubBan,
  scrapeGamersClubNameWithStatus,
  scrapeGamersClubProfile,
};
export default scrapeGamersClubName;
