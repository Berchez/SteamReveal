import { ReportOutcomes } from '@/@types/cheaterReportTypes';
import {
  isAllowedSteamAvatarUrl,
  normalizeCheaterScoreFraction,
  OUTCOME_CARD_PALETTE,
  OUTCOME_TITLE_KEYS,
  truncateText,
} from './cheaterShareMeta';

describe('cheaterShareMeta', () => {
  it('normalizes 0..1 fractions and legacy 0..100 percentages', () => {
    expect(normalizeCheaterScoreFraction(0)).toBe(0);
    expect(normalizeCheaterScoreFraction(0.5)).toBe(0.5);
    expect(normalizeCheaterScoreFraction(0.95)).toBe(0.95);
    expect(normalizeCheaterScoreFraction(1)).toBe(1);
    expect(normalizeCheaterScoreFraction(50)).toBe(0.5);
    expect(normalizeCheaterScoreFraction(100)).toBe(1);
  });

  it('rejects non-finite, negative, out-of-range, and non-number scores', () => {
    expect(normalizeCheaterScoreFraction(NaN)).toBeNull();
    expect(normalizeCheaterScoreFraction(Infinity)).toBeNull();
    expect(normalizeCheaterScoreFraction(-0.1)).toBeNull();
    expect(normalizeCheaterScoreFraction(101)).toBeNull();
    expect(normalizeCheaterScoreFraction('0.5')).toBeNull();
    expect(normalizeCheaterScoreFraction(null)).toBeNull();
  });

  it('allows only official HTTPS Steam avatar CDNs and base64 image data URIs', () => {
    expect(
      isAllowedSteamAvatarUrl('https://avatars.steamstatic.com/abc.jpg'),
    ).toBe(true);
    expect(
      isAllowedSteamAvatarUrl('https://avatars.akamai.steamstatic.com/x.jpg'),
    ).toBe(true);
    expect(
      isAllowedSteamAvatarUrl(
        'https://avatars.cloudflare.steamstatic.com/x.jpg',
      ),
    ).toBe(true);
    expect(isAllowedSteamAvatarUrl('data:image/png;base64,AAAA')).toBe(true);
    expect(
      isAllowedSteamAvatarUrl('data:image/gif;base64,R0lGODlhAQABAAAAACw='),
    ).toBe(true);

    expect(
      isAllowedSteamAvatarUrl('http://avatars.steamstatic.com/x.jpg'),
    ).toBe(false);
    expect(isAllowedSteamAvatarUrl('https://evil.example/a.jpg')).toBe(false);
    expect(isAllowedSteamAvatarUrl('javascript:alert(1)')).toBe(false);
    expect(
      isAllowedSteamAvatarUrl('data:text/html;base64,PHNjcmlwdD4='),
    ).toBe(false);
    expect(isAllowedSteamAvatarUrl('')).toBe(false);
    expect(isAllowedSteamAvatarUrl(null)).toBe(false);
  });

  it('truncates long text safely with ellipsis', () => {
    expect(truncateText('hello', 10)).toBe('hello');
    expect(truncateText('hello', 5)).toBe('hello');
    expect(truncateText('hello world', 8)).toBe('hello w…');
    expect(truncateText('hello', 1)).toBe('…');
  });

  it('covers all 5 outcome keys in palette and title key maps', () => {
    Object.values(ReportOutcomes).forEach((outcome) => {
      expect(OUTCOME_CARD_PALETTE[outcome]).toBeDefined();
      expect(OUTCOME_TITLE_KEYS[outcome]).toBeDefined();
    });
  });
});
