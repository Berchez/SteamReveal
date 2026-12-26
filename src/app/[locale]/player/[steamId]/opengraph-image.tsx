import React from 'react';
import { ImageResponse } from 'next/og';
import { getTranslations } from 'next-intl/server';
import { getVerifiedCheaterVerdict } from '@/lib/analytics/db';
import {
  isAllowedSteamAvatarUrl,
  OUTCOME_CARD_PALETTE,
  OUTCOME_TITLE_KEYS,
  truncateText,
} from '@/lib/cheaterShareMeta';
import { loadOgFonts } from '@/lib/og/ogFonts';
import resolveOgPlayerIdentity from '@/lib/og/resolveOgPlayerIdentity';
import withTimeout from '@/lib/withTimeout';
import {
  DEFAULT_LOCALE,
  SITE_BASE_URL,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from '@/locales';

export const runtime = 'nodejs';
export const revalidate = 3600;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'SteamReveal CS2 & Steam Profile Analysis';

const isSupportedLocale = (value: string): value is SupportedLocale =>
  (SUPPORTED_LOCALES as readonly string[]).includes(value);

const displayHost = SITE_BASE_URL.replace(/^https?:\/\//, '').replace(
  /\/+$/,
  '',
);

export default async function OpenGraphImage({
  params: { locale, steamId },
}: {
  params: { locale: string; steamId: string };
}) {
  const resolvedLocale: SupportedLocale = isSupportedLocale(locale)
    ? locale
    : DEFAULT_LOCALE;

  const [identity, fonts, tCheater, tShare] = await Promise.all([
    resolveOgPlayerIdentity(steamId).catch(() => null),
    loadOgFonts(),
    getTranslations({ locale: resolvedLocale, namespace: 'CheaterReport' }),
    getTranslations({ locale: resolvedLocale, namespace: 'Share' }),
  ]);

  const verdict = identity
    ? await withTimeout(
        getVerifiedCheaterVerdict(identity.steamId),
        'og:verdict',
        2500,
      ).catch(() => null)
    : null;

  const nickname = truncateText(
    identity?.nickname || steamId || 'Steam Profile',
    28,
  );
  const displaySteamId = identity?.steamId ?? steamId;
  const monogram = (nickname.trim().charAt(0) || 'S').toUpperCase();
  const safeAvatarUrl = isAllowedSteamAvatarUrl(identity?.avatarUrl)
    ? identity?.avatarUrl
    : null;

  const palette = verdict
    ? OUTCOME_CARD_PALETTE[verdict.outcome]
    : {
        accent: '#a855f7',
        badgeBg: 'rgba(168, 85, 247, 0.22)',
        badgeText: '#e9d5ff',
      };

  const verdictTitle = verdict
    ? truncateText(tCheater(OUTCOME_TITLE_KEYS[verdict.outcome]), 40)
    : 'SteamReveal';
  const subtitle = truncateText(
    verdict ? tShare('ogCheaterSubtitle') : tShare('ogProfileSubtitle'),
    72,
  );
  const footerUrl = truncateText(
    `${displayHost}/${resolvedLocale}/player/${displaySteamId}`,
    74,
  );

  return new ImageResponse(
    (
      <div
        style={{
          width: '1200px',
          height: '630px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          background:
            'linear-gradient(135deg, #11111d 0%, #1c1430 55%, #12182b 100%)',
          padding: '54px 64px',
          fontFamily: 'Roboto',
          color: '#f3f4f6',
          border: `6px solid ${palette.accent}`,
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '28px' }}>
            {safeAvatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={safeAvatarUrl}
                alt={nickname}
                width={116}
                height={116}
                style={{
                  borderRadius: '24px',
                  border: `3px solid ${palette.accent}`,
                  objectFit: 'cover',
                }}
              />
            ) : (
              <div
                style={{
                  width: '116px',
                  height: '116px',
                  borderRadius: '24px',
                  border: `3px solid ${palette.accent}`,
                  background:
                    'linear-gradient(135deg, #6d28d9 0%, #4c1d95 100%)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '52px',
                  fontWeight: 700,
                  color: '#ffffff',
                }}
              >
                {monogram}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div
                style={{
                  fontSize: '48px',
                  fontWeight: 700,
                  color: '#ffffff',
                  lineHeight: 1.1,
                }}
              >
                {nickname}
              </div>
              <div
                style={{
                  fontSize: '24px',
                  fontWeight: 400,
                  color: '#c4b5fd',
                }}
              >
                {`SteamID: ${truncateText(displaySteamId, 28)}`}
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '12px 24px',
              borderRadius: '999px',
              background: 'rgba(139, 92, 246, 0.22)',
              border: '2px solid rgba(196, 181, 253, 0.45)',
              fontSize: '24px',
              fontWeight: 700,
              color: '#e9d5ff',
            }}
          >
            SteamReveal
          </div>
        </div>

        {/* Center Verdict / Profile Card */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: '18px',
            padding: '38px 44px',
            borderRadius: '24px',
            background: 'rgba(20, 18, 36, 0.85)',
            border: '2px solid rgba(255, 255, 255, 0.10)',
            borderLeft: `10px solid ${palette.accent}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
            <div
              style={{
                width: '56px',
                height: '56px',
                borderRadius: '14px',
                background: palette.badgeBg,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg
                width="32"
                height="32"
                viewBox="0 0 24 24"
                fill="none"
                stroke={palette.badgeText}
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {verdict &&
                (verdict.outcome === 'highlySuspect' ||
                  verdict.outcome === 'suspect') ? (
                  <>
                    <path d="M12 9v4" />
                    <path d="M12 17h.01" />
                    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  </>
                ) : (
                  <>
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    <path d="m9 12 2 2 4-4" />
                  </>
                )}
              </svg>
            </div>
            <div
              style={{
                fontSize: '46px',
                fontWeight: 700,
                color: palette.badgeText,
                lineHeight: 1.1,
              }}
            >
              {verdictTitle}
            </div>
          </div>

          <div
            style={{
              fontSize: '26px',
              fontWeight: 400,
              color: '#d1d5db',
            }}
          >
            {subtitle}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '22px',
            color: '#9ca3af',
          }}
        >
          <div>{footerUrl}</div>
          <div style={{ color: '#a78bfa', fontWeight: 700 }}>
            OSINT • CS2
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts,
    },
  );
}
