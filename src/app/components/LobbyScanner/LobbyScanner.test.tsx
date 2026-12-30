import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import LobbyScanner from './LobbyScanner';

const mockCopyTextToClipboard = jest.fn();
const mockUseGamersClubName = jest.fn();

jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}));

jest.mock('@/app/components/ShareBar/shareLinks', () => ({
  copyTextToClipboard: (...args: unknown[]) => mockCopyTextToClipboard(...args),
}));

jest.mock('@/app/components/UserQuickLinks/useGamersClubName', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockUseGamersClubName(...args),
}));

const globalFetch = jest.fn();

describe('LobbyScanner', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCopyTextToClipboard.mockResolvedValue(true);
    mockUseGamersClubName.mockReturnValue({
      name: null,
      isLoading: false,
      error: null,
      unavailable: false,
    });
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

  it('renders a direct link to Steam Recent Players helper banner', () => {
    render(<LobbyScanner />);
    expect(screen.getByText('recentPlayersHint')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'recentPlayersCta' });
    expect(link).toHaveAttribute(
      'href',
      'https://steamcommunity.com/my/friends/coplay',
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('detects Official Valve CS2 status dump without calling /api/lobby', () => {
    render(<LobbyScanner />);
    const valveDump = [
      '[Client] ---------players--------',
      "[Client] 65280    03:14    8    0     active 786432 'Berchez'",
      '[Client] Official Valve Server',
    ].join('\n');

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: valveDump },
    });
    fireEvent.click(screen.getByRole('button', { name: 'scanButton' }));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('valveStatusError');
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('extracts player profile URLs from pasted Steam Recent Players HTML', () => {
    render(<LobbyScanner />);
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    const html = [
      '<div class="global_header"><a href="https://steamcommunity.com/id/myownnavbar">Me</a></div>',
      '<div class="friend_block_v2"><a class="selectable_overlay" href="https://steamcommunity.com/profiles/76561198000000001"></a></div>',
      '<div class="friend_block_v2"><a class="selectable_overlay" href="https://steamcommunity.com/id/rivalplayer"></a></div>',
    ].join('');

    fireEvent.paste(textarea, {
      clipboardData: {
        getData: (type: string) => (type === 'text/html' ? html : ''),
      },
    });

    expect(textarea.value).toBe(
      'https://steamcommunity.com/profiles/76561198000000001\nhttps://steamcommunity.com/id/rivalplayer',
    );
    expect(screen.getByText('pastedFromHtmlNote:{"count":2}')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'clearButton' }));
    expect(textarea.value).toBe('');
    expect(
      screen.queryByText('pastedFromHtmlNote:{"count":2}'),
    ).not.toBeInTheDocument();
  });

  it('shows FACEIT room not found error when API returns FACEIT_MATCH_NOT_FOUND', async () => {
    globalFetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({
        error: { code: 'FACEIT_MATCH_NOT_FOUND', message: 'Not found' },
      }),
    });

    render(<LobbyScanner />);
    fireEvent.change(screen.getByRole('textbox'), {
      target: {
        value: 'https://www.faceit.com/pt/cs2/room/1-missing-room-id',
      },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'scanButton' }));
    });

    expect(screen.getByRole('alert')).toHaveTextContent('faceitNotFoundError');
  });

  it('displays FACEIT skill level badge and team name when present in player rows', async () => {
    globalFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        players: [
          {
            steamId: '76561198000000010',
            nickname: 'FaceitPro',
            avatarUrl: null,
            countryCode: 'BR',
            accountCreatedAt: '2016-01-01T00:00:00.000Z',
            accountAgeYears: 10,
            isPublic: true,
            vacBanned: false,
            vacBans: 0,
            gameBans: 0,
            daysSinceLastBan: 0,
            economyBan: null,
            verdict: null,
            faceitLevel: 10,
            teamName: 'team_alpha',
          },
        ],
        unresolved: [],
        truncatedCount: 0,
      }),
    });

    render(<LobbyScanner />);
    fireEvent.change(screen.getByRole('textbox'), {
      target: {
        value: 'https://www.faceit.com/en/cs2/room/1-abcdef-1234',
      },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'scanButton' }));
    });

    expect(screen.getByText('faceitLevelBadge:{"level":10}')).toBeInTheDocument();
    expect(screen.getByText('team_alpha')).toBeInTheDocument();
  });

  it('displays cached GC name, high-confidence top city, live GC fallback, and verdict percentage', async () => {
    mockUseGamersClubName.mockImplementation(
      (steamId: string, opts?: { enabled?: boolean }) => {
        if (steamId === '76561198000000021' && opts?.enabled) {
          return {
            name: 'Live GC Player',
            isLoading: false,
            error: null,
            unavailable: false,
          };
        }
        return {
          name: null,
          isLoading: false,
          error: null,
          unavailable: false,
        };
      },
    );

    globalFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        players: [
          {
            steamId: '76561198000000020',
            nickname: 'CachedGuy',
            avatarUrl: null,
            countryCode: 'BR',
            accountCreatedAt: '2016-01-01T00:00:00.000Z',
            accountAgeYears: 10,
            isPublic: true,
            vacBanned: false,
            vacBans: 0,
            gameBans: 0,
            daysSinceLastBan: 0,
            economyBan: null,
            verdict: {
              score: 0.64,
              outcome: 'suspect',
              computedAt: '2026-12-26T00:00:00.000Z',
            },
            gcName: 'Cached Real Name',
            topCity: {
              cityName: 'São Paulo',
              stateName: 'São Paulo',
              countryName: 'Brazil',
              countryCode: 'BR',
              probability: 78.4,
            },
          },
          {
            steamId: '76561198000000021',
            nickname: 'LiveGuy',
            avatarUrl: null,
            countryCode: 'BR',
            accountCreatedAt: '2020-01-01T00:00:00.000Z',
            accountAgeYears: 6,
            isPublic: true,
            vacBanned: false,
            vacBans: 0,
            gameBans: 0,
            daysSinceLastBan: 0,
            economyBan: null,
            verdict: null,
            gcName: null,
            realName: 'Steam Fallback Name',
            topCity: null,
          },
          {
            steamId: '76561198000000022',
            nickname: 'SteamOnlyGuy',
            avatarUrl: null,
            countryCode: 'BR',
            accountCreatedAt: '2018-01-01T00:00:00.000Z',
            accountAgeYears: 8,
            isPublic: true,
            vacBanned: false,
            vacBans: 0,
            gameBans: 0,
            daysSinceLastBan: 0,
            economyBan: null,
            verdict: null,
            gcName: null,
            realName: 'Magrinho da Silva',
            topCity: {
              cityName: 'Belo Horizonte',
              stateName: 'Minas Gerais',
              countryName: 'Brazil',
              countryCode: 'BR',
              probability: 100,
            },
          },
        ],
        unresolved: [],
        truncatedCount: 0,
      }),
    });

    render(<LobbyScanner />);
    fireEvent.change(screen.getByRole('textbox'), {
      target: {
        value: '76561198000000020\n76561198000000021\n76561198000000022',
      },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'scanButton' }));
    });

    expect(screen.getByText('Cached Real Name')).toBeInTheDocument();
    expect(screen.getByText('Live GC Player')).toBeInTheDocument();
    expect(screen.queryByText('Steam Fallback Name')).not.toBeInTheDocument();
    expect(screen.getByText('Magrinho da Silva')).toBeInTheDocument();
    expect(screen.getByText('Belo Horizonte')).toBeInTheDocument();
    expect(screen.getByText('cityProbability:{"probability":100}')).toBeInTheDocument();
    expect(screen.getByText('São Paulo')).toBeInTheDocument();
    expect(screen.getByText('cityProbability:{"probability":78}')).toBeInTheDocument();
    expect(screen.getByText('suspectTitle')).toBeInTheDocument();
    expect(screen.getByText('64%')).toBeInTheDocument();

    // Cached row must NOT trigger a redundant live GC scrape.
    expect(mockUseGamersClubName).toHaveBeenCalledWith('76561198000000020', {
      enabled: false,
    });
    expect(mockUseGamersClubName).toHaveBeenCalledWith('76561198000000021', {
      enabled: true,
    });
    expect(mockUseGamersClubName).toHaveBeenCalledWith('76561198000000022', {
      enabled: true,
    });
  });
});
