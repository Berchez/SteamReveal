// src/app/[locale]/player/[steamId]/page.test.ts
import { UserSummary } from 'steamapi';
import { generateMetadata } from './page';
import getPlayerProfile from '@/lib/getPlayerProfile';

const mockGetPlayerProfile = getPlayerProfile as jest.MockedFunction<
  typeof getPlayerProfile
>;
const mockGetVerifiedCheaterVerdict = jest.fn();

jest.mock('../../../../lib/getPlayerProfile', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('@/lib/analytics/db', () => ({
  getVerifiedCheaterVerdict: (...args: unknown[]) =>
    mockGetVerifiedCheaterVerdict(...args),
}));

jest.mock('next-intl/server', () => ({
  setRequestLocale: jest.fn(),
  getTranslations: jest.fn(
    async ({ namespace }: { namespace?: string }) =>
      (key: string, vars?: Record<string, string>) => {
        if (namespace === 'CheaterReport') {
          const cheaterMap: Record<string, string> = {
            highlySuspectTitle: 'Highly Suspect!',
          };
          return cheaterMap[key] ?? key;
        }
        const map: Record<string, string> = {
          title: `Analyze ${vars?.nickname}'s Steam Profile`,
          description: `See ${vars?.nickname}'s data`,
          descriptionWithVerdict: `See ${vars?.nickname}'s data — CS2 verdict: ${vars?.verdict}`,
          fallbackTitle: 'SteamReveal - Analyze Steam Profiles',
          fallbackDescription: 'SteamReveal is an OSINT tool...',
        };

        return map[key] ?? key;
      },
  ),
}));

describe('generateMetadata for /player/[steamId]', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetVerifiedCheaterVerdict.mockResolvedValue(null);
  });

  it('returns summary_large_image dynamic OG metadata when profile resolves without verdict', async () => {
    mockGetPlayerProfile.mockResolvedValue({
      steamID: '76561198000000001',
      nickname: 'TestUser',
      avatar: {
        large: 'https://example.com/avatar.jpg',
        medium: '',
        small: '',
        hash: '',
      },
    } as UserSummary);

    const metadata = await generateMetadata({
      params: {
        locale: 'en',
        steamId: 'testuser',
      },
    });

    expect(metadata.title).toContain('TestUser');
    expect(metadata.description).toBe("See TestUser's data");
    expect(metadata.openGraph?.images).toEqual([
      {
        url: '/en/player/testuser/opengraph-image',
        width: 1200,
        height: 630,
        alt: "Analyze TestUser's Steam Profile",
      },
    ]);
    expect(metadata.twitter).toMatchObject({
      card: 'summary_large_image',
      images: ['/en/player/testuser/opengraph-image'],
    });
  });

  it('enriches description with verified verdict when available', async () => {
    mockGetPlayerProfile.mockResolvedValue({
      steamID: '76561198000000001',
      nickname: 'TestUser',
      avatar: {
        large: 'https://avatars.steamstatic.com/a.jpg',
        medium: '',
        small: '',
        hash: '',
      },
    } as UserSummary);
    mockGetVerifiedCheaterVerdict.mockResolvedValue({
      score: 0.72,
      outcome: 'highlySuspect',
      computedAt: '2026-12-26T00:00:00.000Z',
    });

    const metadata = await generateMetadata({
      params: {
        locale: 'en',
        steamId: 'testuser',
      },
    });

    expect(metadata.description).toBe(
      "See TestUser's data — CS2 verdict: Highly Suspect!",
    );
  });

  it('degrades to default description when verified verdict lookup rejects', async () => {
    mockGetPlayerProfile.mockResolvedValue({
      steamID: '76561198000000001',
      nickname: 'TestUser',
      avatar: {
        large: 'https://avatars.steamstatic.com/a.jpg',
        medium: '',
        small: '',
        hash: '',
      },
    } as UserSummary);
    mockGetVerifiedCheaterVerdict.mockRejectedValue(new Error('Turso down'));

    const metadata = await generateMetadata({
      params: {
        locale: 'en',
        steamId: 'testuser',
      },
    });

    expect(metadata.description).toBe("See TestUser's data");
  });

  it('falls back to default metadata when profile lookup fails', async () => {
    mockGetPlayerProfile.mockResolvedValue(undefined);

    const metadata = await generateMetadata({
      params: {
        locale: 'en',
        steamId: 'invalid',
      },
    });

    expect(metadata.title).toBe('SteamReveal - Analyze Steam Profiles');
  });
});
