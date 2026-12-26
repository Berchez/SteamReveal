import fs from 'fs';
import path from 'path';

import { SUPPORTED_LOCALES } from '@/locales';
import {
  buildCheaterShareText,
  buildCheaterShortShareText,
  canCopyImageToClipboard,
  copyPngToClipboard,
  pickTopShareReasons,
  renderCheaterCardPng,
} from './cheaterShare';

const EXPECTED_SHARE_KEYS = [
  'ogCheaterSubtitle',
  'ogProfileSubtitle',
  'copySummary',
  'copyImage',
  'imageCopied',
  'downloadImage',
  'imageDownloaded',
  'imageError',
  'shareResultLabel',
] as const;

describe('cheaterShare pure helpers', () => {
  it('picks top reasons per outcome band', () => {
    expect(
      pickTopShareReasons(
        'highlySuspect',
        ['s1', 's2', 's3', 's4'],
        ['i1', 'i2'],
      ),
    ).toEqual(['s1', 's2', 's3']);
    expect(
      pickTopShareReasons('suspect', ['s1', 's2'], ['i1', 'i2']),
    ).toEqual(['s1', 's2']);
    expect(
      pickTopShareReasons('veryTrusted', ['s1'], ['i1', 'i2', 'i3', 'i4']),
    ).toEqual(['i1', 'i2', 'i3']);
    expect(
      pickTopShareReasons('innocent', ['s1'], ['i1', 'i2']),
    ).toEqual(['i1', 'i2']);
    expect(
      pickTopShareReasons('inconclusive', ['s1', 's2', 's3'], ['i1', 'i2']),
    ).toEqual(['s1', 's2', 'i1']);
    expect(
      pickTopShareReasons('inconclusive', ['s1'], ['i1', 'i2', 'i3']),
    ).toEqual(['s1', 'i1', 'i2']);
  });

  it('formats multi-line Discord/WhatsApp summary and compact intent text', () => {
    expect(
      buildCheaterShareText({
        nickname: 'PlayerX',
        verdictTitle: 'Highly Suspect!',
        icon: '🚩',
        reasons: ['Banned on GamersClub', 'New account'],
        url: 'https://steam-reveal.vercel.app/pt/player/76561198000000001',
      }),
    ).toBe(
      '🚩 Highly Suspect! — PlayerX\n• Banned on GamersClub\n• New account\n\nhttps://steam-reveal.vercel.app/pt/player/76561198000000001',
    );

    expect(
      buildCheaterShareText({
        nickname: '',
        verdictTitle: 'Inconclusive',
        icon: '⚖️',
        reasons: [],
        url: 'https://steam-reveal.vercel.app/en/player/76561198000000001',
      }),
    ).toBe(
      '⚖️ Inconclusive\n\nhttps://steam-reveal.vercel.app/en/player/76561198000000001',
    );

    expect(
      buildCheaterShortShareText({
        nickname: 'PlayerX',
        verdictTitle: 'Highly Suspect!',
        icon: '🚩',
      }),
    ).toBe('🚩 PlayerX: Highly Suspect! — SteamReveal');
  });

  it('renders a PNG blob via Canvas 2D and falls back cleanly on disallowed avatar URL', async () => {
    const fakeBlob = new Blob(['png-bytes'], { type: 'image/png' });
    const mockGradient = { addColorStop: jest.fn() };
    const mockCtx = {
      createLinearGradient: jest.fn(() => mockGradient),
      fillRect: jest.fn(),
      beginPath: jest.fn(),
      roundRect: jest.fn(),
      moveTo: jest.fn(),
      lineTo: jest.fn(),
      quadraticCurveTo: jest.fn(),
      arc: jest.fn(),
      closePath: jest.fn(),
      fill: jest.fn(),
      stroke: jest.fn(),
      save: jest.fn(),
      restore: jest.fn(),
      clip: jest.fn(),
      drawImage: jest.fn(),
      fillText: jest.fn(),
      measureText: jest.fn((txt: string) => ({ width: txt.length * 10 })),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 0,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
    };
    const origCreate = document.createElement.bind(document);
    const spy = jest.spyOn(document, 'createElement').mockImplementation((tag) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: jest.fn(() => mockCtx),
          toBlob: jest.fn((cb: (b: Blob | null) => void) => cb(fakeBlob)),
        } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    });

    try {
      const blob = await renderCheaterCardPng({
        steamId: '76561198000000001',
        nickname: 'PlayerX',
        avatarUrl: 'https://evil.example/avatar.png',
        outcome: 'highlySuspect',
        verdictTitle: 'Highly Suspect!',
        reasons: ['Banned on GamersClub — strong cheating signal'],
        footerUrl: 'steam-reveal.vercel.app/en/player/76561198000000001',
        subtitle: 'CS2 Cheater Risk Analysis',
      });
      expect(blob).toBe(fakeBlob);
      expect(mockCtx.fillText).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('handles ClipboardItem support and write failure gracefully', async () => {
    const origClipboardItem = (globalThis as Record<string, unknown>)
      .ClipboardItem;
    const origClipboard = navigator.clipboard;

    try {
      delete (globalThis as Record<string, unknown>).ClipboardItem;
      expect(canCopyImageToClipboard()).toBe(false);
      await expect(
        copyPngToClipboard(new Blob(['x'], { type: 'image/png' })),
      ).resolves.toBe(false);

      const write = jest.fn().mockResolvedValueOnce(undefined);
      (globalThis as Record<string, unknown>).ClipboardItem = class {
        constructor(public items: Record<string, Blob>) {}
      };
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { write },
      });
      expect(canCopyImageToClipboard()).toBe(true);
      await expect(
        copyPngToClipboard(new Blob(['x'], { type: 'image/png' })),
      ).resolves.toBe(true);

      write.mockRejectedValueOnce(new Error('Permission denied'));
      await expect(
        copyPngToClipboard(new Blob(['x'], { type: 'image/png' })),
      ).resolves.toBe(false);
    } finally {
      if (origClipboardItem === undefined) {
        delete (globalThis as Record<string, unknown>).ClipboardItem;
      } else {
        (globalThis as Record<string, unknown>).ClipboardItem =
          origClipboardItem;
      }
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: origClipboard,
      });
    }
  });
});

describe('Shareable cheater result i18n parity', () => {
  it.each([...SUPPORTED_LOCALES])(
    'defines Metadata.Player.descriptionWithVerdict and all Share keys in %s',
    (locale) => {
      const parsed = JSON.parse(
        fs.readFileSync(
          path.join(process.cwd(), 'messages', `${locale}.json`),
          'utf8',
        ),
      ) as {
        Metadata?: { Player?: Record<string, string> };
        Share?: Record<string, string>;
      };

      const descWithVerdict = parsed.Metadata?.Player?.descriptionWithVerdict;
      expect(typeof descWithVerdict).toBe('string');
      expect(descWithVerdict).toContain('{nickname}');
      expect(descWithVerdict).toContain('{verdict}');

      EXPECTED_SHARE_KEYS.forEach((key) => {
        const val = parsed.Share?.[key];
        expect(typeof val).toBe('string');
        expect((val ?? '').length).toBeGreaterThan(0);
      });
    },
  );
});
