/**
 * @jest-environment node
 */

import fs from 'fs';
import path from 'path';

const mockImageResponseCalls: Array<{
  element: unknown;
  options: {
    width?: number;
    height?: number;
    fonts?: Array<{ name: string; weight: number; data: ArrayBuffer }>;
  };
}> = [];

jest.mock('next/og', () => ({
  ImageResponse: class MockImageResponse extends Response {
    constructor(
      element: unknown,
      options: {
        width?: number;
        height?: number;
        fonts?: Array<{ name: string; weight: number; data: ArrayBuffer }>;
      },
    ) {
      mockImageResponseCalls.push({ element, options });
      super(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    }
  },
}));

const mockResolveOgPlayerIdentity = jest.fn();
const mockGetVerifiedCheaterVerdict = jest.fn();

jest.mock('@/lib/og/resolveOgPlayerIdentity', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockResolveOgPlayerIdentity(...args),
}));

jest.mock('@/lib/analytics/db', () => ({
  getVerifiedCheaterVerdict: (...args: unknown[]) =>
    mockGetVerifiedCheaterVerdict(...args),
}));

jest.mock('next-intl/server', () => ({
  getTranslations: jest.fn(
    async ({
      locale,
      namespace,
    }: {
      locale: string;
      namespace: string;
    }) => {
      const raw = fs.readFileSync(
        path.join(process.cwd(), 'messages', `${locale}.json`),
        'utf8',
      );
      const parsed = JSON.parse(raw) as Record<string, Record<string, string>>;
      const ns = parsed[namespace] ?? {};
      return (key: string) => ns[key] ?? key;
    },
  ),
}));

import OpenGraphImage from './opengraph-image';

const STEAM_ID = '76561198000000001';

const stringifyTree = (node: unknown): string => JSON.stringify(node);

describe('player opengraph-image', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockImageResponseCalls.length = 0;
    global.fetch = jest.fn(async () => {
      throw new Error('Unexpected network fetch during offline OG render');
    }) as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('passes bundled Roboto 400/700 fonts and renders Cyrillic (ru) verdict text offline', async () => {
    mockResolveOgPlayerIdentity.mockResolvedValue({
      steamId: STEAM_ID,
      nickname: 'ПрофильТест',
      avatarUrl: 'https://avatars.steamstatic.com/full.jpg',
    });
    mockGetVerifiedCheaterVerdict.mockResolvedValue({
      score: 0.72,
      outcome: 'highlySuspect',
      computedAt: '2026-12-26T00:00:00.000Z',
    });

    const response = await OpenGraphImage({
      params: { locale: 'ru', steamId: STEAM_ID },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(mockImageResponseCalls).toHaveLength(1);
    const { element, options } = mockImageResponseCalls[0];
    expect(options.width).toBe(1200);
    expect(options.height).toBe(630);
    expect(options.fonts).toHaveLength(2);
    expect(options.fonts?.[0]).toMatchObject({ name: 'Roboto', weight: 400 });
    expect(options.fonts?.[1]).toMatchObject({ name: 'Roboto', weight: 700 });
    const serialized = stringifyTree(element);
    expect(serialized).toContain('ПрофильТест');
    expect(serialized).toContain('https://avatars.steamstatic.com/full.jpg');
    expect(serialized).toContain('Анализ риска читов в CS2');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('renders profile-only card when verdict is absent or profile is unresolved', async () => {
    mockResolveOgPlayerIdentity.mockResolvedValueOnce({
      steamId: STEAM_ID,
      nickname: 'CleanPlayer',
      avatarUrl: null,
    });
    mockGetVerifiedCheaterVerdict.mockResolvedValueOnce(null);
    await OpenGraphImage({ params: { locale: 'en', steamId: STEAM_ID } });

    expect(stringifyTree(mockImageResponseCalls[0].element)).toContain(
      'CleanPlayer',
    );
    expect(stringifyTree(mockImageResponseCalls[0].element)).toContain(
      'Steam OSINT',
    );

    mockResolveOgPlayerIdentity.mockResolvedValueOnce(null);
    await OpenGraphImage({ params: { locale: 'pt', steamId: 'unknown-id' } });
    expect(stringifyTree(mockImageResponseCalls[1].element)).toContain(
      'unknown-id',
    );
  });

  it('skips disallowed avatar URLs and degrades cleanly when verdict read fails', async () => {
    mockResolveOgPlayerIdentity.mockResolvedValue({
      steamId: STEAM_ID,
      nickname: 'EvilHost',
      avatarUrl: 'https://evil.example/track.png',
    });
    mockGetVerifiedCheaterVerdict.mockRejectedValue(new Error('Turso down'));

    const response = await OpenGraphImage({
      params: { locale: 'en', steamId: STEAM_ID },
    });
    expect(response.status).toBe(200);
    const serialized = stringifyTree(mockImageResponseCalls[0].element);
    expect(serialized).not.toContain('evil.example');
    expect(serialized).toContain('EvilHost');
    expect(serialized).toContain('Steam OSINT');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
