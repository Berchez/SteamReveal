import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import LobbyScanner from './LobbyScanner';

const mockCopyTextToClipboard = jest.fn();

jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}));

jest.mock('@/app/components/ShareBar/shareLinks', () => ({
  copyTextToClipboard: (...args: unknown[]) => mockCopyTextToClipboard(...args),
}));

const globalFetch = jest.fn();

describe('LobbyScanner', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCopyTextToClipboard.mockResolvedValue(true);
    global.fetch = globalFetch as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('shows validation error when submitting empty input', () => {
    render(<LobbyScanner />);
    fireEvent.click(screen.getByRole('button', { name: 'scanButton' }));
    expect(screen.getByRole('alert')).toHaveTextContent('emptyError');
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('scans lobby, displays KPIs + rows + direct links, and copies summary', async () => {
    globalFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        players: [
          {
            steamId: '76561198000000002',
            nickname: 'CheaterOne',
            avatarUrl: null,
            countryCode: null,
            accountCreatedAt: null,
            accountAgeYears: 0.4,
            isPublic: false,
            vacBanned: true,
            vacBans: 1,
            gameBans: 0,
            daysSinceLastBan: 20,
            economyBan: null,
            verdict: {
              score: 0.72,
              outcome: 'highlySuspect',
              computedAt: '2026-12-26T00:00:00.000Z',
            },
          },
          {
            steamId: '76561198000000001',
            nickname: 'LegitOne',
            avatarUrl: 'https://avatars.steamstatic.com/1.jpg',
            countryCode: 'BR',
            accountCreatedAt: '2017-01-01T00:00:00.000Z',
            accountAgeYears: 9.5,
            isPublic: true,
            vacBanned: false,
            vacBans: 0,
            gameBans: 0,
            daysSinceLastBan: 0,
            economyBan: null,
            verdict: null,
          },
        ],
        unresolved: ['missingvanity'],
        truncatedCount: 1,
      }),
    });

    render(<LobbyScanner />);
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: '76561198000000002\n76561198000000001' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'scanButton' }));
    });

    expect(screen.getAllByTestId('lobby-player-row')).toHaveLength(2);
    expect(screen.getByText('CheaterOne')).toBeInTheDocument();
    expect(screen.getByText('highlySuspectTitle')).toBeInTheDocument();
    expect(screen.getByText('missingvanity', { exact: false })).toBeInTheDocument();

    const links = screen.getAllByRole('link', { name: 'investigate' });
    expect(links[0]).toHaveAttribute('href', '/en/player/76561198000000002');
    expect(links[1]).toHaveAttribute('href', '/en/player/76561198000000001');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'copySummary' }));
    });
    expect(mockCopyTextToClipboard).toHaveBeenCalledWith(
      expect.stringContaining('CheaterOne'),
    );
  });
});
