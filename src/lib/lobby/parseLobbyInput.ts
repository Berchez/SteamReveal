import { isPlausibleSteamId64 } from '@/lib/steamId';

export const MAX_LOBBY_PLAYERS = 10;

const STEAM_ID64_BASE = BigInt('76561197960265728');

export type LobbyInputTarget =
  | { type: 'steamId64'; value: string }
  | { type: 'vanity'; value: string };

export interface ParsedLobbyInput {
  targets: LobbyInputTarget[];
  truncatedCount: number;
}

/**
 * Converts legacy SteamID2 (`STEAM_0:X:Y` or `STEAM_1:X:Y`) to SteamID64.
 */
export function steamId2To64(steamId2: string): string | null {
  const match = steamId2.trim().match(/^STEAM_[0-1]:([0-1]):(\d+)$/i);
  if (!match) return null;
  const y = BigInt(match[1]);
  const z = BigInt(match[2]);
  const result = (STEAM_ID64_BASE + z * BigInt(2) + y).toString();
  return isPlausibleSteamId64(result) ? result : null;
}

/**
 * Converts SteamID3 (`[U:1:Z]`) to SteamID64.
 */
export function steamId3To64(steamId3: string): string | null {
  const match = steamId3.trim().match(/^\[U:1:(\d+)\]$/i);
  if (!match) return null;
  const z = BigInt(match[1]);
  const result = (STEAM_ID64_BASE + z).toString();
  return isPlausibleSteamId64(result) ? result : null;
}

const TOKEN_RE =
  /https?:\/\/(?:www\.)?steamcommunity\.com\/profiles\/(\d{17})(?=[/?#\s"'<>]|$)|https?:\/\/(?:www\.)?steamcommunity\.com\/id\/([a-zA-Z0-9_-]{2,64})(?=[/?#\s"'<>]|$)|\[U:1:(\d+)\]|STEAM_[0-1]:([0-1]):(\d+)|\b(\d{17})\b/gi;

/**
 * Parses CS2/CS:GO console `status` output, Steam profile URLs, vanity URLs,
 * SteamID2, SteamID3, and SteamID64s into a deduplicated list capped at
 * `MAX_LOBBY_PLAYERS` (preserving input order).
 */
export function parseLobbyInput(
  rawText: string,
  maxPlayers = MAX_LOBBY_PLAYERS,
): ParsedLobbyInput {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return { targets: [], truncatedCount: 0 };
  }

  const seen = new Set<string>();
  const allTargets: LobbyInputTarget[] = [];

  const pushTarget = (target: LobbyInputTarget) => {
    const dedupeKey =
      target.type === 'steamId64'
        ? `64:${target.value}`
        : `vanity:${target.value.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    allTargets.push(target);
  };

  TOKEN_RE.lastIndex = 0;
  let match = TOKEN_RE.exec(rawText);
  while (match !== null) {
    if (match[1] && isPlausibleSteamId64(match[1])) {
      pushTarget({ type: 'steamId64', value: match[1] });
    } else if (match[2]) {
      pushTarget({ type: 'vanity', value: match[2] });
    } else if (match[3]) {
      const converted = steamId3To64(`[U:1:${match[3]}]`);
      if (converted) pushTarget({ type: 'steamId64', value: converted });
    } else if (match[4] && match[5]) {
      const converted = steamId2To64(`STEAM_1:${match[4]}:${match[5]}`);
      if (converted) pushTarget({ type: 'steamId64', value: converted });
    } else if (match[6] && isPlausibleSteamId64(match[6])) {
      pushTarget({ type: 'steamId64', value: match[6] });
    }
    match = TOKEN_RE.exec(rawText);
  }

  const limit = Math.max(1, Math.min(MAX_LOBBY_PLAYERS, Math.floor(maxPlayers)));
  if (allTargets.length > limit) {
    return {
      targets: allTargets.slice(0, limit),
      truncatedCount: allTargets.length - limit,
    };
  }
  return { targets: allTargets, truncatedCount: 0 };
}
