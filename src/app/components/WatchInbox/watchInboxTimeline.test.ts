import fs from 'fs';
import path from 'path';

import { SUPPORTED_LOCALES } from '@/locales';
import {
  buildInboxTimeline,
  computeBanUnread,
  parseInboxBanAlerts,
  type InboxBanAlert,
  type InboxNotification,
} from './watchInboxTimeline';

const TARGET_A = '76561198000000009';
const TARGET_B = '76561198000000010';

const makeSearch = (
  searchId: string,
  searchedAt: string,
): InboxNotification => ({
  searchId,
  searchedAt,
  cheaterChecked: false,
  requesterCountry: null,
});

describe('parseInboxBanAlerts', () => {
  it('parses unrevealed rows without disclosing stray target fields', () => {
    const parsed = parseInboxBanAlerts([
      {
        id: 1,
        subscribedAt: '2026-09-01T00:00:00.000Z',
        notifiedAt: '2026-09-10T00:00:00.000Z',
        revealedAt: null,
        targetSteamId: TARGET_A,
        targetNickname: 'LeakAttempt',
      },
      {
        id: 2,
        subscribedAt: '2026-09-02T00:00:00.000Z',
        notifiedAt: '2026-09-11T00:00:00.000Z',
        // omitted revealedAt: rolling-deploy backwards compatibility
      },
    ]);

    expect(parsed).toEqual([
      {
        id: 1,
        subscribedAt: '2026-09-01T00:00:00.000Z',
        notifiedAt: '2026-09-10T00:00:00.000Z',
        revealedAt: null,
      },
      {
        id: 2,
        subscribedAt: '2026-09-02T00:00:00.000Z',
        notifiedAt: '2026-09-11T00:00:00.000Z',
        revealedAt: null,
      },
    ]);
    expect(parsed[0]).not.toHaveProperty('targetSteamId');
    expect(parsed[0]).not.toHaveProperty('targetNickname');
  });

  it('parses revealed rows and normalizes whitespace-only nicknames to null', () => {
    const parsed = parseInboxBanAlerts([
      {
        id: 3,
        subscribedAt: '2026-09-01T00:00:00.000Z',
        notifiedAt: '2026-09-10T00:00:00.000Z',
        revealedAt: '2026-09-12T00:00:00.000Z',
        targetSteamId: TARGET_A,
        targetNickname: '  PlayerX  ',
      },
      {
        id: 4,
        subscribedAt: '2026-09-01T00:00:00.000Z',
        notifiedAt: '2026-09-10T00:00:00.000Z',
        revealedAt: '2026-09-12T00:00:00.000Z',
        targetSteamId: TARGET_B,
        targetNickname: '   ',
      },
    ]);

    expect(parsed).toEqual([
      {
        id: 3,
        subscribedAt: '2026-09-01T00:00:00.000Z',
        notifiedAt: '2026-09-10T00:00:00.000Z',
        revealedAt: '2026-09-12T00:00:00.000Z',
        targetSteamId: TARGET_A,
        targetNickname: 'PlayerX',
      },
      {
        id: 4,
        subscribedAt: '2026-09-01T00:00:00.000Z',
        notifiedAt: '2026-09-10T00:00:00.000Z',
        revealedAt: '2026-09-12T00:00:00.000Z',
        targetSteamId: TARGET_B,
        targetNickname: null,
      },
    ]);
  });

  it('drops malformed rows and hostile revealed targetSteamIds fail-closed', () => {
    const parsed = parseInboxBanAlerts([
      null,
      { id: 0, notifiedAt: '2026-09-10T00:00:00.000Z' },
      { id: -5, notifiedAt: '2026-09-10T00:00:00.000Z' },
      { id: '7', notifiedAt: '2026-09-10T00:00:00.000Z' },
      { id: 8, notifiedAt: '' },
      { id: 9, notifiedAt: '2026-09-10T00:00:00.000Z', revealedAt: 123 },
      {
        id: 10,
        notifiedAt: '2026-09-10T00:00:00.000Z',
        revealedAt: '2026-09-12T00:00:00.000Z',
        targetSteamId: 'javascript:alert(1)',
      },
      {
        id: 11,
        notifiedAt: '2026-09-10T00:00:00.000Z',
        revealedAt: '2026-09-12T00:00:00.000Z',
        targetSteamId: '../evil',
      },
      {
        id: 12,
        notifiedAt: '2026-09-10T00:00:00.000Z',
        revealedAt: '2026-09-12T00:00:00.000Z',
      },
    ]);

    expect(parsed).toEqual([]);
  });
});

describe('computeBanUnread', () => {
  const revealedAlert: InboxBanAlert = {
    id: 12,
    subscribedAt: '2026-09-01T00:00:00.000Z',
    notifiedAt: '2026-09-10T00:00:00.000Z',
    revealedAt: '2026-09-12T00:00:00.000Z',
    targetSteamId: TARGET_A,
    targetNickname: 'PlayerX',
  };
  const unrevealed5: InboxBanAlert = {
    id: 5,
    subscribedAt: '2026-09-01T00:00:00.000Z',
    notifiedAt: '2026-09-10T00:00:00.000Z',
    revealedAt: null,
  };
  const unrevealed8: InboxBanAlert = {
    id: 8,
    subscribedAt: '2026-09-01T00:00:00.000Z',
    notifiedAt: '2026-09-11T00:00:00.000Z',
    revealedAt: null,
  };

  it('ignores revealed alerts even on a fresh browser (seenMax = 0)', () => {
    expect(computeBanUnread([revealedAlert], 0, false)).toEqual({
      unread: 0,
      nextSeenMax: null,
    });
  });

  it('counts only unrevealed alerts above seenMax', () => {
    expect(
      computeBanUnread([unrevealed5, unrevealed8, revealedAlert], 5, false),
    ).toEqual({
      unread: 1,
      nextSeenMax: null,
    });
  });

  it('never regresses seenMax downward when marking visible as seen', () => {
    expect(computeBanUnread([unrevealed5], 10, true)).toEqual({
      unread: 0,
      nextSeenMax: null,
    });
    expect(computeBanUnread([unrevealed5, unrevealed8], 5, true)).toEqual({
      unread: 0,
      nextSeenMax: 8,
    });
  });
});

describe('buildInboxTimeline', () => {
  it('pins unrevealed alerts and merges revealed alerts chronologically with searches', () => {
    const unrevealed: InboxBanAlert = {
      id: 1,
      subscribedAt: '2026-09-01T00:00:00.000Z',
      notifiedAt: '2026-09-10T00:00:00.000Z',
      revealedAt: null,
    };
    const revealed: InboxBanAlert = {
      id: 2,
      subscribedAt: '2026-12-01T00:00:00.000Z',
      notifiedAt: '2026-12-20T15:12:00.000Z',
      revealedAt: '2026-12-21T00:00:00.000Z',
      targetSteamId: TARGET_A,
      targetNickname: 'PlayerX',
    };
    const newer = makeSearch('s-new', '2026-12-25T20:40:00.000Z');
    const older = makeSearch('s-old', '2026-12-18T18:05:00.000Z');

    const { unrevealed: pinned, timeline } = buildInboxTimeline(
      [newer, older],
      [unrevealed, revealed],
      20,
    );

    expect(pinned).toEqual([unrevealed]);
    expect(timeline.map((e) => (e.kind === 'search' ? e.item.searchId : `ban-${e.alert.id}`))).toEqual([
      's-new',
      'ban-2',
      's-old',
    ]);
  });

  it('caps only the merged timeline at limit and breaks timestamp ties deterministically', () => {
    const searches = Array.from({ length: 20 }, (_, i) =>
      makeSearch(
        `s-${i}`,
        `2026-12-${String(25 - Math.floor(i / 2)).padStart(2, '0')}T${String(23 - (i % 2)).padStart(2, '0')}:00:00.000Z`,
      ),
    );
    const oldRevealed: InboxBanAlert = {
      id: 99,
      subscribedAt: '2026-09-01T00:00:00.000Z',
      notifiedAt: '2026-09-26T19:11:04.735Z',
      revealedAt: '2026-09-26T19:14:00.000Z',
      targetSteamId: TARGET_A,
      targetNickname: 'OldBanned',
    };
    const tieRevealed: InboxBanAlert = {
      id: 100,
      subscribedAt: '2026-12-01T00:00:00.000Z',
      notifiedAt: searches[0].searchedAt,
      revealedAt: '2026-12-26T00:00:00.000Z',
      targetSteamId: TARGET_B,
      targetNickname: 'TieBanned',
    };
    const unrevealed: InboxBanAlert = {
      id: 101,
      subscribedAt: '2026-09-01T00:00:00.000Z',
      notifiedAt: '2026-09-02T00:00:00.000Z',
      revealedAt: null,
    };

    const { unrevealed: pinned, timeline } = buildInboxTimeline(
      searches,
      [unrevealed, oldRevealed, tieRevealed],
      20,
    );

    expect(pinned).toEqual([unrevealed]);
    expect(timeline).toHaveLength(20);
    expect(timeline[0]).toMatchObject({ kind: 'ban_revealed', alert: tieRevealed });
    expect(timeline.some((e) => e.kind === 'ban_revealed' && e.alert.id === 99)).toBe(false);
  });
});

describe('Watch ban-alert revealed i18n parity', () => {
  it.each([...SUPPORTED_LOCALES])(
    'defines watchBanAlertRevealedBody ({name}, no HTML) and watchBanAlertViewProfile in %s',
    (locale) => {
      const messagesPath = path.join(
        process.cwd(),
        'messages',
        `${locale}.json`,
      );
      const parsed = JSON.parse(fs.readFileSync(messagesPath, 'utf8')) as {
        Watch?: Record<string, string>;
      };
      const body = parsed.Watch?.watchBanAlertRevealedBody;
      const viewProfile = parsed.Watch?.watchBanAlertViewProfile;

      expect(typeof body).toBe('string');
      expect(body?.length).toBeGreaterThan(0);
      expect(body).toContain('{name}');
      expect(body).not.toMatch(/[<>]/);
      expect(typeof viewProfile).toBe('string');
      expect(viewProfile?.length).toBeGreaterThan(0);
    },
  );
});
