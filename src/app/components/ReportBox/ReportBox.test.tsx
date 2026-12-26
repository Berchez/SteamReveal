import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import ReportBox from './ReportBox';

const mockCopyTextToClipboard = jest.fn();
const mockRenderCheaterCardPng = jest.fn();
const mockCopyPngToClipboard = jest.fn();
const mockDownloadPngBlob = jest.fn();
const mockCanCopyImageToClipboard = jest.fn();

jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));

jest.mock('@/app/components/ShareBar/shareLinks', () => ({
  ...jest.requireActual('@/app/components/ShareBar/shareLinks'),
  copyTextToClipboard: (...args: unknown[]) => mockCopyTextToClipboard(...args),
}));

jest.mock('./cheaterShare', () => ({
  ...jest.requireActual('./cheaterShare'),
  renderCheaterCardPng: (...args: unknown[]) =>
    mockRenderCheaterCardPng(...args),
  copyPngToClipboard: (...args: unknown[]) => mockCopyPngToClipboard(...args),
  downloadPngBlob: (...args: unknown[]) => mockDownloadPngBlob(...args),
  canCopyImageToClipboard: () => mockCanCopyImageToClipboard(),
}));

const STEAM_ID = '76561198000000001';

describe('ReportBox share bar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCopyTextToClipboard.mockResolvedValue(true);
    mockRenderCheaterCardPng.mockResolvedValue(
      new Blob(['png'], { type: 'image/png' }),
    );
    mockCopyPngToClipboard.mockResolvedValue(true);
    mockCanCopyImageToClipboard.mockReturnValue(true);
  });

  it('hides share bar when steamId is omitted and keeps selector classes intact', () => {
    const { container } = render(
      <ReportBox
        color="red"
        icon="🚩"
        title="Highly Suspect!"
        description="Critical warning"
        outcome="highlySuspect"
        suspicionReasons={['Banned on GamersClub']}
      />,
    );

    expect(container.firstChild).toHaveClass(
      'bg-purple-900',
      'border-2',
      'border-red-500',
    );
    expect(screen.queryByTestId('cheater-share-bar')).not.toBeInTheDocument();
  });

  it('copies formatted Discord summary and renders X/WhatsApp intent links', async () => {
    render(
      <ReportBox
        color="red"
        icon="🚩"
        title="Highly Suspect!"
        description="Critical warning"
        outcome="highlySuspect"
        suspicionReasons={['Banned on GamersClub', 'New account']}
        steamId={STEAM_ID}
        nickname="PlayerX"
      />,
    );

    expect(screen.getByTestId('cheater-share-bar')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'copySummary' }));
    });

    expect(mockCopyTextToClipboard).toHaveBeenCalledWith(
      expect.stringContaining('🚩 Highly Suspect! — PlayerX'),
    );
    expect(mockCopyTextToClipboard).toHaveBeenCalledWith(
      expect.stringContaining('• Banned on GamersClub'),
    );
    expect(screen.getByText('copied')).toBeInTheDocument();

    const xLink = screen.getByRole('link', { name: 'shareOnX' });
    const waLink = screen.getByRole('link', { name: 'shareOnWhatsApp' });
    expect(xLink).toHaveAttribute('target', '_blank');
    expect(xLink).toHaveAttribute('rel', 'noopener noreferrer');
    expect(xLink.getAttribute('href')).toContain('x.com/intent/post');
    expect(waLink.getAttribute('href')).toContain('wa.me/');
  });

  it('downloads PNG with sanitized filename', async () => {
    render(
      <ReportBox
        color="orange"
        icon="🔍"
        title="Suspect!"
        description="Suspicious"
        outcome="suspect"
        suspicionReasons={['Low playtime']}
        steamId={STEAM_ID}
        nickname="PlayerX"
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'downloadImage' }));
    });

    expect(mockRenderCheaterCardPng).toHaveBeenCalledTimes(1);
    expect(mockDownloadPngBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      `steamreveal-cheater-${STEAM_ID}.png`,
    );
    expect(screen.getByText('imageDownloaded')).toBeInTheDocument();
  });

  it('falls back to downloading PNG when clipboard image copy returns false', async () => {
    mockCopyPngToClipboard.mockResolvedValueOnce(false);
    render(
      <ReportBox
        color="red"
        icon="🚩"
        title="Highly Suspect!"
        description="Critical"
        outcome="highlySuspect"
        suspicionReasons={['Banned on FACEIT']}
        steamId={STEAM_ID}
        nickname="PlayerX"
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'copyImage' }));
    });

    expect(mockCopyPngToClipboard).toHaveBeenCalledTimes(1);
    expect(mockDownloadPngBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      `steamreveal-cheater-${STEAM_ID}.png`,
    );
    expect(screen.getByText('imageDownloaded')).toBeInTheDocument();
  });
});
