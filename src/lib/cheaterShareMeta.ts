import type { ReportOutcomeKey } from '@/@types/cheaterReportTypes';

export interface OutcomeCardPalette {
  accent: string;
  badgeBg: string;
  badgeText: string;
}

export const OUTCOME_CARD_PALETTE: Record<
  ReportOutcomeKey,
  OutcomeCardPalette
> = {
  highlySuspect: {
    accent: '#ef4444',
    badgeBg: 'rgba(239, 68, 68, 0.20)',
    badgeText: '#fca5a5',
  },
  suspect: {
    accent: '#f97316',
    badgeBg: 'rgba(249, 115, 22, 0.20)',
    badgeText: '#fdba74',
  },
  inconclusive: {
    accent: '#eab308',
    badgeBg: 'rgba(234, 179, 8, 0.20)',
    badgeText: '#fde047',
  },
  innocent: {
    accent: '#22c55e',
    badgeBg: 'rgba(34, 197, 94, 0.20)',
    badgeText: '#86efac',
  },
  veryTrusted: {
    accent: '#10b981',
    badgeBg: 'rgba(16, 185, 129, 0.20)',
    badgeText: '#6ee7b7',
  },
};

export const OUTCOME_TITLE_KEYS: Record<
  ReportOutcomeKey,
  | 'veryTrustedTitle'
  | 'innocentTitle'
  | 'inconclusiveTitle'
  | 'suspectTitle'
  | 'highlySuspectTitle'
> = {
  veryTrusted: 'veryTrustedTitle',
  innocent: 'innocentTitle',
  inconclusive: 'inconclusiveTitle',
  suspect: 'suspectTitle',
  highlySuspect: 'highlySuspectTitle',
};

const ALLOWED_STEAM_AVATAR_HOSTS = new Set([
  'avatars.steamstatic.com',
  'avatars.akamai.steamstatic.com',
  'avatars.cloudflare.steamstatic.com',
]);

const BASE64_IMAGE_DATA_URI_RE =
  /^data:image\/(png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/;

/**
 * Normalizes a cheater score to a 0..1 fraction (supporting legacy 0..100
 * values). Returns null for invalid, negative, non-finite, or >100 inputs.
 */
export function normalizeCheaterScoreFraction(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  if (raw < 0 || raw > 100) return null;
  return raw > 1 ? raw / 100 : raw;
}

/**
 * Restricts remote avatar fetches (Satori OG + Canvas CORS) to official HTTPS
 * Steam CDN hosts or safe base64 image data URIs (mock fixtures).
 */
export function isAllowedSteamAvatarUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length === 0) return false;
  if (BASE64_IMAGE_DATA_URI_RE.test(url)) return true;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      ALLOWED_STEAM_AVATAR_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export function truncateText(text: string, maxLen: number): string {
  if (maxLen <= 0) return '';
  if (text.length <= maxLen) return text;
  if (maxLen === 1) return '…';
  return `${text.slice(0, maxLen - 1)}…`;
}
