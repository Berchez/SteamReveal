/**
 * Pure parser for GamersClub cookies copied from browser DevTools, HTTP
 * `Cookie:` headers, or `.env`/key=value snippets.
 *
 * Security: error messages never echo raw cookie values.
 */

export type ParsedGcCookies = {
  sessionCookie: string;
  cfClearance: string;
  sessionExpiresAt: string | null;
};

export type ParseGcCookiesResult =
  | { ok: true; cookies: ParsedGcCookies }
  | { ok: false; error: string };

// Reject whitespace, semicolons, quotes, and C0/DEL control characters.
// eslint-disable-next-line no-control-regex
const VALID_COOKIE_VALUE_REGEX = /^[^\s;"'\u0000-\u001f\u007f]+$/;

type CandidateValue = {
  value: string;
  preferredDomain: boolean;
  expiresAt: string | null;
};

const isGamersClubDomain = (domain: string | undefined): boolean => {
  if (!domain) return false;
  const normalized = domain.trim().toLowerCase();
  return (
    normalized === 'gamersclub.com.br' ||
    normalized === '.gamersclub.com.br' ||
    normalized.endsWith('.gamersclub.com.br')
  );
};

const parseIsoExpiry = (raw: string | undefined): string | null => {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^session$/i.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

const stripQuotes = (value: string): string => {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
};

const isValidCookieValue = (value: string): boolean =>
  value.length > 0 && VALID_COOKIE_VALUE_REGEX.test(value);

const pickCandidate = (
  current: CandidateValue | null,
  next: CandidateValue,
): CandidateValue => {
  if (!current) return next;
  const currentValid = isValidCookieValue(current.value);
  const nextValid = isValidCookieValue(next.value);
  if (currentValid && !nextValid) return current;
  if (!currentValid && nextValid) return next;
  if (current.preferredDomain && !next.preferredDomain) return current;
  return next;
};

const parseTsv = (
  lines: string[],
): { session: CandidateValue | null; clearance: CandidateValue | null } => {
  let session: CandidateValue | null = null;
  let clearance: CandidateValue | null = null;

  lines.forEach((line) => {
    if (!line.includes('\t')) return;
    const cols = line.split('\t');
    if (cols.length < 2) return;
    const name = cols[0].trim();
    const value = cols[1].trim();
    const domain = cols[2];
    const expires = cols[4];

    if (name === 'gclubsess') {
      session = pickCandidate(session, {
        value,
        preferredDomain: isGamersClubDomain(domain),
        expiresAt: parseIsoExpiry(expires),
      });
    } else if (name === 'cf_clearance') {
      clearance = pickCandidate(clearance, {
        value,
        preferredDomain: isGamersClubDomain(domain),
        expiresAt: null,
      });
    }
  });

  return { session, clearance };
};

const parseCookieHeaderOrKv = (
  text: string,
): { session: CandidateValue | null; clearance: CandidateValue | null } => {
  let session: CandidateValue | null = null;
  let clearance: CandidateValue | null = null;

  const rawLines = text.split(/\r?\n/);
  const segments: string[] = [];

  rawLines.forEach((rawLine) => {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine || trimmedLine.startsWith('#')) return;
    const withoutCookiePrefix = trimmedLine.replace(/^\s*cookie\s*:\s*/i, '');
    // Preserve `.env` assignments (e.g. GAMERSCLUB_USER_AGENT="Mozilla/5.0 (...; ...)")
    // intact instead of splitting inside quoted values on semicolons.
    if (/^[A-Z][A-Z0-9_]*\s*=/.test(withoutCookiePrefix)) {
      segments.push(withoutCookiePrefix);
    } else if (withoutCookiePrefix.includes(';')) {
      withoutCookiePrefix.split(';').forEach((part) => segments.push(part));
    } else {
      segments.push(withoutCookiePrefix);
    }
  });

  segments.forEach((segment) => {
    const trimmed = segment.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) return;

    const key = trimmed.slice(0, eqIdx).trim();
    const rawVal = trimmed.slice(eqIdx + 1).trim();
    const value = stripQuotes(rawVal);

    if (key === 'gclubsess' || key === 'GAMERSCLUB_SESSION_COOKIE') {
      session = pickCandidate(session, {
        value,
        preferredDomain: false,
        expiresAt: null,
      });
    } else if (key === 'cf_clearance' || key === 'GAMERSCLUB_CF_CLEARANCE') {
      clearance = pickCandidate(clearance, {
        value,
        preferredDomain: false,
        expiresAt: null,
      });
    }
  });

  return { session, clearance };
};

export const parseGcCookies = (raw: string): ParseGcCookiesResult => {
  const withoutBom = raw.replace(/^\uFEFF/, '');
  const trimmed = withoutBom.trim();
  if (!trimmed) {
    return { ok: false, error: 'Input is empty — copy GamersClub cookies first.' };
  }

  const lines = withoutBom.split(/\r?\n/);
  const hasTsv = lines.some((line) => line.includes('\t'));
  const parsed = hasTsv ? parseTsv(lines) : parseCookieHeaderOrKv(trimmed);

  const missing: string[] = [];
  if (!parsed.session || !parsed.session.value) missing.push('gclubsess');
  if (!parsed.clearance || !parsed.clearance.value) missing.push('cf_clearance');
  if (missing.length > 0) {
    return {
      ok: false,
      error: `Missing required cookie(s): ${missing.join(', ')}.`,
    };
  }

  const sessionCookie = parsed.session!.value;
  const cfClearance = parsed.clearance!.value;

  if (!VALID_COOKIE_VALUE_REGEX.test(sessionCookie)) {
    return {
      ok: false,
      error: 'Invalid gclubsess value (contains whitespace, quotes, semicolon, or control characters).',
    };
  }
  if (!VALID_COOKIE_VALUE_REGEX.test(cfClearance)) {
    return {
      ok: false,
      error: 'Invalid cf_clearance value (contains whitespace, quotes, semicolon, or control characters).',
    };
  }

  return {
    ok: true,
    cookies: {
      sessionCookie,
      cfClearance,
      sessionExpiresAt: parsed.session!.expiresAt,
    },
  };
};

export default parseGcCookies;
