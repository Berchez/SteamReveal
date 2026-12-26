import { generateMetadata } from './layout';
import { getTranslations } from 'next-intl/server';
import { DEFAULT_LOCALE, LOCALE_PATHS, SITE_BASE_URL } from '../../locales';

jest.mock('./globals.css', () => ({}));
jest.mock('react-toastify/dist/ReactToastify.css', () => ({}));
jest.mock('next/dynamic', () => () => () => null);
jest.mock('next/font/google', () => ({
  Roboto: () => ({ variable: '--font-roboto' }),
  Inknut_Antiqua: () => ({ variable: '--font-inknut' }),
}));
jest.mock('next/script', () => () => null);
jest.mock('next-intl', () => ({
  NextIntlClientProvider: ({ children }: { children: React.ReactNode }) =>
    children,
  useMessages: jest.fn(() => ({})),
}));
jest.mock('next-intl/server', () => ({
  setRequestLocale: jest.fn(),
  getTranslations: jest.fn(),
}));
jest.mock('@/app/templates/Home/HomeProvider', () => () => null);
jest.mock('@/app/components/SiteNav/SiteNav', () => () => null);
jest.mock('@/toast.provider', () => () => null);

const mockedGetTranslations = getTranslations as jest.MockedFunction<
  typeof getTranslations
>;

describe('RootLayout generateMetadata', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetTranslations.mockImplementation(
      (async ({ locale }: { locale?: string }) =>
        (key: string) =>
          `${locale}:${key}`) as unknown as typeof getTranslations,
    );
  });

  it('sets locale-specific canonical and localized description for a supported locale', async () => {
    const metadata = await generateMetadata({ params: { locale: 'pt' } });

    expect(mockedGetTranslations).toHaveBeenCalledWith({
      locale: 'pt',
      namespace: 'Default',
    });
    expect(metadata.metadataBase?.toString()).toBe(`${SITE_BASE_URL}/`);
    expect(metadata.alternates?.canonical).toBe(`${SITE_BASE_URL}/pt`);
    expect(metadata.alternates?.languages).toEqual({
      en: LOCALE_PATHS.en,
      pt: LOCALE_PATHS.pt,
      ru: LOCALE_PATHS.ru,
      de: LOCALE_PATHS.de,
      es: LOCALE_PATHS.es,
      fr: LOCALE_PATHS.fr,
      uk: LOCALE_PATHS.uk,
      pl: LOCALE_PATHS.pl,
      'x-default': `${SITE_BASE_URL}${LOCALE_PATHS.en}`,
    });
    expect(metadata.description).toBe('pt:websiteDescription');
    expect(metadata.openGraph?.description).toBe('pt:websiteDescription');
    expect(metadata.twitter?.description).toBe('pt:websiteDescription');
  });

  it('falls back to DEFAULT_LOCALE when locale is unsupported', async () => {
    const metadata = await generateMetadata({ params: { locale: 'xx' } });

    expect(mockedGetTranslations).toHaveBeenCalledWith({
      locale: DEFAULT_LOCALE,
      namespace: 'Default',
    });
    expect(metadata.alternates?.canonical).toBe(
      `${SITE_BASE_URL}/${DEFAULT_LOCALE}`,
    );
    expect(metadata.description).toBe(`${DEFAULT_LOCALE}:websiteDescription`);
    expect(metadata.openGraph?.description).toBe(
      `${DEFAULT_LOCALE}:websiteDescription`,
    );
    expect(metadata.twitter?.description).toBe(
      `${DEFAULT_LOCALE}:websiteDescription`,
    );
  });
});
