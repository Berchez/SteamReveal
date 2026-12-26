import { isSteamId64 } from '@/lib/steamId';

export interface InboxNotification {
  /** Producing search id (searches.id — the React key, stable forever). */
  searchId: string;
  /** When the viewed search ran (searches.searched_at, UTC ISO). */
  searchedAt: string;
  /** Whether the searcher opened the cheater report for that search. */
  cheaterChecked: boolean;
  /** Searcher country (2-letter, uppercase) — null when unknown/legacy. */
  requesterCountry: string | null;
}

export interface UnrevealedInboxBanAlert {
  /** Subscription id — the opaque reveal handle. */
  id: number;
  subscribedAt: string;
  notifiedAt: string;
  revealedAt: null;
}

export interface RevealedInboxBanAlert {
  /** Subscription id (ban_watch_subscriptions.id). */
  id: number;
  subscribedAt: string;
  notifiedAt: string;
  revealedAt: string;
  /** Disclosed target SteamID64 (always validated with isSteamId64). */
  targetSteamId: string;
  /** Best-effort nickname from profiles (null when unavailable). */
  targetNickname: string | null;
}

export type InboxBanAlert = UnrevealedInboxBanAlert | RevealedInboxBanAlert;

export type InboxTimelineItem =
  | { kind: 'search'; sortAt: string; item: InboxNotification }
  | { kind: 'ban_revealed'; sortAt: string; alert: RevealedInboxBanAlert };

/**
 * Parses the API's banAlerts payload strictly into the discriminated union:
 * - Omitted/null revealedAt -> unrevealed (rolling-deploy backwards compat;
 *   stray identifying fields are stripped).
 * - String revealedAt -> revealed (targetSteamId validated with isSteamId64;
 *   malformed/hostile values drop the row fail-closed).
 */
export function parseInboxBanAlerts(raw: unknown): InboxBanAlert[] {
  if (!Array.isArray(raw)) return [];
  const parsed: InboxBanAlert[] = [];
  raw.forEach((row) => {
    if (typeof row !== 'object' || row === null) return;
    const {
      id,
      subscribedAt,
      notifiedAt,
      revealedAt,
      targetSteamId,
      targetNickname,
    } = row as {
      id?: unknown;
      subscribedAt?: unknown;
      notifiedAt?: unknown;
      revealedAt?: unknown;
      targetSteamId?: unknown;
      targetNickname?: unknown;
    };
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) return;
    if (typeof notifiedAt !== 'string' || notifiedAt.length === 0) return;
    const normalizedSubscribedAt =
      typeof subscribedAt === 'string' ? subscribedAt : notifiedAt;

    if (revealedAt === null || revealedAt === undefined) {
      parsed.push({
        id,
        subscribedAt: normalizedSubscribedAt,
        notifiedAt,
        revealedAt: null,
      });
      return;
    }

    if (typeof revealedAt !== 'string' || revealedAt.length === 0) return;
    if (typeof targetSteamId !== 'string' || !isSteamId64(targetSteamId)) {
      return;
    }
    const trimmedNickname =
      typeof targetNickname === 'string' ? targetNickname.trim() : '';
    parsed.push({
      id,
      subscribedAt: normalizedSubscribedAt,
      notifiedAt,
      revealedAt,
      targetSteamId,
      targetNickname: trimmedNickname.length > 0 ? trimmedNickname : null,
    });
  });
  return parsed;
}

/**
 * Computes unread count solely from unrevealed ban alerts so already-revealed
 * alerts never relight the bell badge on fresh browsers / incognito sessions.
 * Returns nextSeenMax only when seenMax should advance (never regresses).
 */
export function computeBanUnread(
  alerts: InboxBanAlert[],
  seenMax: number,
  markVisibleAsSeen: boolean,
): { unread: number; nextSeenMax: number | null } {
  const unrevealed = alerts.filter(
    (alert): alert is UnrevealedInboxBanAlert => alert.revealedAt === null,
  );
  if (markVisibleAsSeen) {
    const maxUnrevealed = unrevealed.reduce(
      (max, alert) => Math.max(max, alert.id),
      0,
    );
    return {
      unread: 0,
      nextSeenMax: maxUnrevealed > seenMax ? maxUnrevealed : null,
    };
  }
  return {
    unread: unrevealed.filter((alert) => alert.id > seenMax).length,
    nextSeenMax: null,
  };
}

/**
 * Splits ban alerts into pinned unrevealed rows and a single chronological
 * timeline merging profile searches + revealed ban alerts, newest first,
 * capped at `limit`.
 */
export function buildInboxTimeline(
  notifications: InboxNotification[],
  alerts: InboxBanAlert[],
  limit: number,
): { unrevealed: UnrevealedInboxBanAlert[]; timeline: InboxTimelineItem[] } {
  const unrevealed: UnrevealedInboxBanAlert[] = [];
  const merged: InboxTimelineItem[] = notifications.map((item) => ({
    kind: 'search',
    sortAt: item.searchedAt,
    item,
  }));

  alerts.forEach((alert) => {
    if (alert.revealedAt === null) {
      unrevealed.push(alert);
    } else {
      merged.push({
        kind: 'ban_revealed',
        sortAt: alert.notifiedAt,
        alert,
      });
    }
  });

  merged.sort((a, b) => {
    const aMs = Date.parse(a.sortAt);
    const bMs = Date.parse(b.sortAt);
    const aValid = Number.isFinite(aMs);
    const bValid = Number.isFinite(bMs);
    if (aValid && bValid && bMs !== aMs) return bMs - aMs;
    if (aValid !== bValid) return aValid ? -1 : 1;
    const strCmp = b.sortAt.localeCompare(a.sortAt);
    if (strCmp !== 0) return strCmp;
    if (a.kind === b.kind) return 0;
    return a.kind === 'ban_revealed' ? -1 : 1;
  });

  const safeLimit = Math.max(0, Math.floor(limit));
  return {
    unrevealed,
    timeline: merged.slice(0, safeLimit),
  };
}
