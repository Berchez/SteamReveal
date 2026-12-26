import React from 'react';
import { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import Home from '@/app/templates/Home';
import { getVerifiedCheaterVerdict } from '@/lib/analytics/db';
import { OUTCOME_TITLE_KEYS } from '@/lib/cheaterShareMeta';
import getPlayerProfile from '@/lib/getPlayerProfile';
import withTimeout from '@/lib/withTimeout';
import { SITE_BASE_URL, SUPPORTED_LOCALES } from '@/locales';

export const revalidate = 21600;

// Every Steam profile is generated on demand; an empty list opts the dynamic
// route into the ISR/prerender cache instead of per-request SSR.
export function generateStaticParams() {
  return [];
}

interface PlayerPageProps {
  params: {
    locale: string;
    steamId: string;
  };
}

export async function generateMetadata({
  params: { locale, steamId },
}: PlayerPageProps): Promise<Metadata> {
  setRequestLocale(locale);
  const profile = await getPlayerProfile(steamId);
  const t = await getTranslations({ locale, namespace: 'Metadata.Player' });

  if (!profile) {
    return {
      title: t('fallbackTitle'),
      description: t('fallbackDescription'),
    };
  }

  const verdict = profile.steamID
    ? await withTimeout(
        getVerifiedCheaterVerdict(profile.steamID),
        'metadata:verdict',
        2000,
      ).catch(() => null)
    : null;

  const title = t('title', { nickname: profile.nickname });
  let description = t('description', { nickname: profile.nickname });
  if (verdict) {
    const tCheater = await getTranslations({
      locale,
      namespace: 'CheaterReport',
    });
    description = t('descriptionWithVerdict', {
      nickname: profile.nickname,
      verdict: tCheater(OUTCOME_TITLE_KEYS[verdict.outcome]),
    });
  }

  const canonicalPath = `/${locale}/player/${encodeURIComponent(steamId)}`;
  const ogImageUrl = `${canonicalPath}/opengraph-image`;
  const languages = {
    ...Object.fromEntries(
      SUPPORTED_LOCALES.map((supported) => [
        supported,
        `/${supported}/player/${encodeURIComponent(steamId)}`,
      ]),
    ),
    'x-default': `${SITE_BASE_URL}/en/player/${encodeURIComponent(steamId)}`,
  };

  return {
    title,
    description,
    alternates: {
      canonical: `${SITE_BASE_URL}${canonicalPath}`,
      languages,
    },
    openGraph: {
      title,
      description,
      url: canonicalPath,
      siteName: 'SteamReveal',
      type: 'profile',
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [ogImageUrl],
    },
  };
}

export default async function PlayerPage({
  params: { locale, steamId },
}: PlayerPageProps) {
  setRequestLocale(locale);
  const initialProfile = await getPlayerProfile(steamId);

  const jsonLd = initialProfile
    ? {
        '@context': 'https://schema.org',
        '@type': 'ProfilePage',
        url: `${SITE_BASE_URL}/${locale}/player/${encodeURIComponent(steamId)}`,
        mainEntity: {
          '@type': 'Person',
          name: initialProfile.nickname,
          identifier: initialProfile.steamID,
          ...(initialProfile.avatar?.large
            ? { image: initialProfile.avatar.large }
            : {}),
          ...(initialProfile.url ? { sameAs: [initialProfile.url] } : {}),
        },
      }
    : null;

  return (
    <>
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c'),
          }}
        />
      )}
      <Home initialProfile={initialProfile} />
    </>
  );
}
