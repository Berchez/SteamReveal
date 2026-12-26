import type {
  FriendGcNameEntry,
  FriendRecord,
  LocationGuess,
  GameSnapshotEntry,
  ModalEventKind,
  ModalKind,
  NewSearchInput,
} from '@/lib/analytics/types';
import { MODAL_EVENTS, MODAL_KINDS } from '@/lib/analytics/types';
import {
  normalizeFriendsVisibility,
  type FriendsVisibility,
} from '@/lib/analytics/friendsVisibility';
import {
  MAX_FRIENDS,
  MAX_GAMES_SNAPSHOT,
  MAX_LOCATION_GUESSES,
} from '@/lib/analytics/normalize';
import { normalizeCountryCode } from '@/lib/countryFlag';

/**
 * Body parsing for the analytics write routes.
 *
 * This used to live inline on the local proxy (src/proxy-local/server.ts);
 * now the Vercel routes normalize the payload themselves before pushing it
 * straight into the Turso DAL. The frontend sends exactly this shape (see
 * src/app/templates/Home/shared/analytics/homeAnalyticsUtils.ts), but the
 * parsers stay defensive: optional fields accept only their expected type
 * and fall back to null.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const nullableString = (value: unknown, maxLength = 2000): string | null =>
  typeof value === 'string' && value.length <= maxLength ? value : null;

const nullableBoundedNumber = (
  value: unknown,
  min: number,
  max: number,
): number | null =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= min &&
  value <= max
    ? value
    : null;

const REQUESTER_LOCALE_REGEX = /^[A-Za-z]{2,5}(-[A-Za-z]{2,5})?$/;
const REQUESTER_BROWSER_LANGUAGE_REGEX = /^[A-Za-z0-9-]+$/;

const nullableLocale = (value: unknown): string | null =>
  typeof value === 'string' &&
  value.length <= 10 &&
  REQUESTER_LOCALE_REGEX.test(value)
    ? value
    : null;

const nullableBrowserLanguage = (value: unknown): string | null =>
  typeof value === 'string' &&
  value.length <= 35 &&
  REQUESTER_BROWSER_LANGUAGE_REGEX.test(value)
    ? value
    : null;

const nullableCityId = (value: unknown): string | number | null => {
  if (typeof value === 'string') return nullableString(value, 64);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  return null;
};

const MAX_SEARCH_ID_LENGTH = 64;
const MAX_MUTUAL_OR_BANNED_COUNT = 10_000;
const MAX_PLAYTIME_HOURS = 1_000_000;
const MAX_DURATION_MS = 3_600_000;

// Steam64 IDs are always exactly 17 digits (76561197960265728 + accountID,
// the max uint32 accountID still lands at 17 digits). The real frontend sends
// them straight from the Steam API; filtering to this shape means an abusive
// or malformed payload can't stuff arbitrary strings into a 0–100 confidence
// column that real users will later eyeball on the dashboard.
const STEAM64_ID_REGEX = /^\d{17}$/;

// Optional-ish friend fields must accept only their expected types so a
// wrong-typed value (e.g. mutualCount as a string) never sneaks into a REAL
// column read back as null on the dashboard. Each field accepts undefined,
// null, or its declared type, with the same length bounds as nullableString().
const isValidFriend = (value: unknown): value is FriendRecord => {
  if (!isRecord(value)) return false;
  if (typeof value.steamId !== 'string' || !STEAM64_ID_REGEX.test(value.steamId)) {
    return false;
  }

  const optionalString = (field: unknown): boolean =>
    field === undefined ||
    field === null ||
    (typeof field === 'string' && field.length <= 2000);

  const optionalMutualCount = (field: unknown): boolean =>
    field === undefined ||
    field === null ||
    (typeof field === 'number' &&
      Number.isFinite(field) &&
      field >= 0 &&
      field <= MAX_MUTUAL_OR_BANNED_COUNT);

  // Probability is a 0–100 percentage everywhere it's produced (cheater model
  // and location triangulation both emit 0–100; the real archive peaks at
  // ~99.99). Accept undefined/null (friends don't always carry it) but bound
  // any actual number to that scale so a malformed 400+ or negative value
  // can't be stored as if it were a believable confidence.
  const optionalProbability = (field: unknown): boolean =>
    field === undefined ||
    field === null ||
    (typeof field === 'number' &&
      Number.isFinite(field) &&
      field >= 0 &&
      field <= 100);

  return (
    optionalString(value.nickname) &&
    optionalString(value.gcName) &&
    optionalString(value.countryCode) &&
    optionalMutualCount(value.mutualCount) &&
    optionalProbability(value.probability)
  );
};

const isValidGame = (value: unknown): value is GameSnapshotEntry =>
  isRecord(value) &&
  typeof value.name === 'string' &&
  value.name.length <= 2000 &&
  value.name.trim().length > 0 &&
  typeof value.playtimeHours === 'number' &&
  Number.isFinite(value.playtimeHours) &&
  value.playtimeHours >= 0 &&
  value.playtimeHours <= MAX_PLAYTIME_HOURS;

// The nested location object is stored as JSON (TEXT), so its optional fields
// must stay strings — a stray number/boolean elsewhere would still serialize,
// but every field is bounded the same way the top-level strings are.
const isValidLocationGuess = (value: unknown): value is LocationGuess => {
  if (!isRecord(value)) return false;
  // Location confidence is a 0–100 percentage (same scale as friend
  // probability; the real archive peaks around 99.99).
  if (
    typeof value.probability !== 'number' ||
    !Number.isFinite(value.probability) ||
    value.probability < 0 ||
    value.probability > 100
  ) {
    return false;
  }
  if (!isRecord(value.location)) return false;

  const cappedString = (field: unknown): boolean =>
    field === undefined ||
    (typeof field === 'string' && field.length <= 2000);

  return (
    cappedString(value.location.cityName) &&
    cappedString(value.location.stateName) &&
    cappedString(value.location.countryName) &&
    cappedString(value.location.countryCode)
  );
};

const parseFriendsVisibility = (value: unknown): FriendsVisibility | null =>
  normalizeFriendsVisibility(value);

// Searcher identity is NEVER taken from the body (forgeable) — the
// route resolves it from the sealed session cookie and passes it
// straight to the DAL. The Omit<> makes that compiler-enforced: this
// object deliberately carries NO searcherSteamId key (a future
// `searcherSteamId: body.x` here would be a type error, not a review
// catch), and the route adds the session value after the spread.
export const parseRecordBody = (
  body: unknown,
): Omit<NewSearchInput, 'searcherSteamId'> | null => {
  if (!isRecord(body)) return null;

  const { profile, friends, gamesSnapshot } = body;

  if (!isRecord(profile)) return null;
  const { steamId } = profile;
  if (typeof steamId !== 'string' || !STEAM64_ID_REGEX.test(steamId)) return null;

  const deviceValue =
    body.device === 'mobile' || body.device === 'desktop' ? body.device : null;

  return {
    profile: {
      steamId,
      steamUrl: nullableString(profile.steamUrl),
      nickname: nullableString(profile.nickname),
      gcName: nullableString(profile.gcName),
      countryCode: nullableString(profile.countryCode),
      stateCode: nullableString(profile.stateCode),
      cityId: nullableCityId(profile.cityId),
    },
    friends: Array.isArray(friends)
      ? friends.filter(isValidFriend).slice(0, MAX_FRIENDS)
      : [],
    friendsVisibility: parseFriendsVisibility(body.friendsVisibility),
    gamesSnapshot: Array.isArray(gamesSnapshot)
      ? gamesSnapshot.filter(isValidGame).slice(0, MAX_GAMES_SNAPSHOT)
      : null,
    isCSActive: typeof body.isCSActive === 'boolean' ? body.isCSActive : null,
    requesterLocale: nullableLocale(body.requesterLocale),
    // Normalized at the boundary (single choke point): 'br' and 'BR'
    // must not become two buckets/flags downstream. Malformed values
    // fall back to null like every other optional field here.
    requesterCountry: normalizeCountryCode(body.requesterCountry),
    requesterBrowserLanguage: nullableBrowserLanguage(
      body.requesterBrowserLanguage,
    ),
    device: deviceValue,
    locationGuess: Array.isArray(body.locationGuess)
      ? body.locationGuess.filter(isValidLocationGuess).slice(0, MAX_LOCATION_GUESSES)
      : null,
    durationMs: nullableBoundedNumber(body.durationMs, 0, MAX_DURATION_MS),
  };
};

export interface ParsedCheaterInput {
  searchId: string;
  score: number;
  bannedFriendsCount: number | null;
}

export const parseCheaterBody = (body: unknown): ParsedCheaterInput | null => {
  if (!isRecord(body)) return null;
  if (
    typeof body.searchId !== 'string' ||
    body.searchId.length === 0 ||
    body.searchId.length > MAX_SEARCH_ID_LENGTH
  ) {
    return null;
  }
  // The score is mostly a 0–100 percentage (the dashboard normalizes legacy
  // 0–1 fractions — e.g. cheater.model output — into that scale), so bound it
  // like friend/location probability: any finite number within 0–100 is a
  // believable confidence, anything else is garbage.
  if (
    typeof body.score !== 'number' ||
    !Number.isFinite(body.score) ||
    body.score < 0 ||
    body.score > 100
  ) {
    return null;
  }

  return {
    searchId: body.searchId,
    score: body.score,
    bannedFriendsCount: nullableBoundedNumber(
      body.bannedFriendsCount,
      0,
      MAX_MUTUAL_OR_BANNED_COUNT,
    ),
  };
};

export interface ParsedFriendGcNamesInput {
  searchId: string;
  gcNames: FriendGcNameEntry[];
}

/**
 * Body parsing for the friend-GC-name backfill (POST /api/recordAnalyticsFriends).
 *
 * Unlike the friends in parseRecordBody, gcName here is a CONFIRMED name the
 * UI already resolved — only non-empty strings are accepted (a null/failed
 * scrape is never sent, see friendGcNameStore). Each entry is dropped
 * individually so one bad pair can't reject a whole batch; the list is capped
 * at MAX_FRIENDS like the friends table it updates.
 */
export const parseFriendGcNamesBody = (
  body: unknown,
): ParsedFriendGcNamesInput | null => {
  if (!isRecord(body)) return null;
  if (
    typeof body.searchId !== 'string' ||
    body.searchId.length === 0 ||
    body.searchId.length > MAX_SEARCH_ID_LENGTH
  ) {
    return null;
  }

  const rawGcNames = body.gcNames;
  if (!Array.isArray(rawGcNames)) {
    return { searchId: body.searchId, gcNames: [] };
  }

  const gcNames: FriendGcNameEntry[] = [];
  rawGcNames.forEach((value) => {
    if (!isRecord(value)) return;
    const { steamId, gcName } = value;
    if (typeof steamId !== 'string' || !STEAM64_ID_REGEX.test(steamId)) return;
    if (typeof gcName !== 'string' || gcName.trim().length === 0) return;
    if (gcName.length > 2000) return;
    gcNames.push({ steamId, gcName });
  });

  return { searchId: body.searchId, gcNames: gcNames.slice(0, MAX_FRIENDS) };
};

export interface ParsedLoginFunnelInput {
  event: 'login_cta_clicked' | 'login_popup_shown' | 'login_popup_cta_clicked';
  sessionId: string;
  searchId: string | null;
}

/**
 * Body parsing for the login-funnel beacons (POST
 * /api/recordAnalyticsLogin): the navbar CTA plus the login-prompt popup
 * steps. The popup shares this route (same rate-limit/skip conventions,
 * one limiter to reason about) and the DAL branches by event into the two
 * tables.
 *
 * ONLY client-reportable steps are accepted here: a forged
 * `login_completed` from the browser would let anyone fake conversions, so
 * completions enter exclusively server-side (completeProvenLogin → DAL).
 * sessionId is required (1–64 chars — generated UUIDs are 36; the client
 * always sends one, falling back to an ephemeral id when storage is
 * blocked, because a missing sid would drop the click row entirely and
 * undercount the funnel's denominator). A NULL sid from a hostile client
 * is rejected outright — it can't join the per-session funnel.
 * searchId is optional (clicks happen outside searches too) and, when
 * present, only length-checked: it is deliberately NOT validated against
 * the searches table (best-effort correlation, same philosophy as the
 * friend-GC-name backfill; the column has no FK by schema design), so a
 * plausible-but-fake string from a hostile client can land there. It only
 * ever feeds aggregate correlation — nothing reads it back per-row.
 */
export const parseLoginFunnelBody = (
  body: unknown,
): ParsedLoginFunnelInput | null => {
  if (!isRecord(body)) return null;
  if (
    body.event !== 'login_cta_clicked' &&
    body.event !== 'login_popup_shown' &&
    body.event !== 'login_popup_cta_clicked'
  ) {
    return null;
  }
  if (
    typeof body.sessionId !== 'string' ||
    body.sessionId.length === 0 ||
    body.sessionId.length > 64
  ) {
    return null;
  }
  const searchId =
    typeof body.searchId === 'string' && body.searchId.length > 0
      ? body.searchId
      : null;
  if (searchId !== null && searchId.length > 64) return null;
  return { event: body.event, sessionId: body.sessionId, searchId };
};

export interface ParsedModalEventInput {
  modal: ModalKind;
  event: ModalEventKind;
}

/**
 * Body parsing for the promo-modal engagement beacons (POST
 * /api/recordAnalyticsModals): SponsorMe / SupportMe / login-prompt,
 * each reporting shown / cta_clicked / closed / dismissed.
 *
 * Counts only, so the body carries no identifiers at all (no session,
 * no search — see 018): the allowlist IS the whole validation, modal ×
 * event, anything else is a 400. The lists derive from the shared
 * MODAL_KINDS / MODAL_EVENTS tuples (types.ts) so a new modal can't land
 * in the types and silently 400 here — or vice versa.
 */
export const parseModalEventBody = (
  body: unknown,
): ParsedModalEventInput | null => {
  if (!isRecord(body)) return null;
  if (
    typeof body.modal !== 'string' ||
    !(MODAL_KINDS as readonly string[]).includes(body.modal)
  ) {
    return null;
  }
  if (
    typeof body.event !== 'string' ||
    !(MODAL_EVENTS as readonly string[]).includes(body.event)
  ) {
    return null;
  }
  return {
    modal: body.modal as ModalKind,
    event: body.event as ModalEventKind,
  };
};