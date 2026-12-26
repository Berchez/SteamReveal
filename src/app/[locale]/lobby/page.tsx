import React from 'react';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import LobbyScanner from '@/app/components/LobbyScanner';
import { SITE_BASE_URL, SUPPORTED_LOCALES } from '@/locales';

interface LobbyPageProps {
  params: {
    locale: string;
  };
}

export async function generateMetadata({
  params: { locale },
}: LobbyPageProps): Promise<Metadata> {
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Lobby' });
  const canonicalPath = `/${locale}/lobby`;
  const languages = Object.fromEntries(
    SUPPORTED_LOCALES.map((supported) => [supported, `/${supported}/lobby`]),
  );

  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    alternates: {
      canonical: `${SITE_BASE_URL}${canonicalPath}`,
      languages: {
        ...languages,
        'x-default': `${SITE_BASE_URL}/en/lobby`,
      },
    },
    openGraph: {
      title: t('metaTitle'),
      description: t('metaDescription'),
      url: canonicalPath,
      siteName: 'SteamReveal',
      type: 'website',
    },
  };
}

export default function LobbyPage({ params: { locale } }: LobbyPageProps) {
  setRequestLocale(locale);
  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#120d21_0%,#19112e_55%,#0f101f_100%)]">
      <LobbyScanner />
    </main>
  );
}
