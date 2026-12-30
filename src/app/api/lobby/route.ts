import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/apiError';
import {
  getLobbyEnrichmentBatch,
  getVerifiedCheaterVerdictsBatch,
} from '@/lib/analytics/db';
import type {
  LobbyEnrichment,
  LobbyTopCity,
  VerifiedCheaterVerdict,
} from '@/lib/analytics/types';
import { normalizeCountryCode } from '@/lib/countryFlag';
import { getLocationDetails } from '@/app/templates/Home/hooks/search/homeUtils';
import getSteamApiKey from '@/lib/getSteamApiKey';
import logRouteError from '@/lib/logRouteError';
import {
  extractFaceitMatchId,
  isOfficialValveStatusWithoutIds,
  MAX_LOBBY_PLAYERS,
  parseLobbyInput,
} from '@/lib/lobby/parseLobbyInput';
import { createRateLimiter, getRequestIp } from '@/lib/rateLimit';
import { isSteamId64 } from '@/lib/steamId';
import { sanitizeSteamNickname } from '@/lib/steamNickname';
import withTimeout from '@/lib/withTimeout';

export const runtime = 'nodejs';
export const revalidate = 0;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 15;
const lobbyRateLimiter = createRateLimiter(
  RATE_LIMIT_WINDOW_MS,
  RATE_LIMIT_MAX,
);

const STEAM_TIMEOUT_MS = 6000;
const VERDICTS_TIMEOUT_MS = 2500;

interface RawSteamSummary {
  steamid?: string;
  personaname?: string;
  realname?: string;
  avatarmedium?: string;
  avatarfull?: string;
  communityvisibilitystate?: number;
  loccountrycode?: string;
  locstatecode?: string;
  loccityid?: number | string;
  timecreated?: number;
}

interface RawSteamBan {
  SteamId?: string;
  VACBanned?: boolean;
  NumberOfVACBans?: number;
  NumberOfGameBans?: number;
  DaysSinceLastBan?: number;
  EconomyBan?: string;
}

export interface LobbyPlayerResult {
  steamId: string;
  nickname: string;
  avatarUrl: string | null;
  countryCode: string | null;
  accountCreatedAt: string | null;
  accountAgeYears: number | null;
  isPublic: boolean;
  vacBanned: boolean;
  vacBans: number;
  gameBans: number;
  daysSinceLastBan: number;
  economyBan: string | null;
  verdict: VerifiedCheaterVerdict | null;
  gcName: string | null;
  realName: string | null;
  topCity: LobbyTopCity | null;
  faceitLevel: number | null;
  teamName: string | null;
}

interface FaceitMatchPlayerMeta {
  faceitLevel: number | null;
  teamName: string | null;
}

interface RawFaceitRosterPlayer {
  game_player_id?: unknown;
  game_skill_level?: unknown;
}

interface RawFaceitTeam {
  name?: unknown;
  roster?: RawFaceitRosterPlayer[];
}

async function fetchFaceitMatchPlayers(
  matchId: string,
  faceitApiKey: string,
): Promise<{
  steamIds: string[];
  metaBySteamId: Map<string, FaceitMatchPlayerMeta>;
} | null> {
  try {
    const res = await withTimeout(
      fetch(
        `https://open.faceit.com/data/v4/matches/${encodeURIComponent(matchId)}`,
        {
          headers: {
            Authorization: `Bearer ${faceitApiKey}`,
            Accept: 'application/json',
          },
          cache: 'no-store',
        },
      ),
      'lobby:FaceitMatch',
      4500,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      teams?: { faction1?: RawFaceitTeam; faction2?: RawFaceitTeam };
    };
    const factions = [data?.teams?.faction1, data?.teams?.faction2];
    const steamIds: string[] = [];
    const metaBySteamId = new Map<string, FaceitMatchPlayerMeta>();
    factions.forEach((team) => {
      const teamName =
        typeof team?.name === 'string' && team.name.trim().length > 0
          ? team.name.trim()
          : null;
      (team?.roster ?? []).forEach((player) => {
        const id = player?.game_player_id;
        if (!isSteamId64(id) || metaBySteamId.has(id)) return;
        if (steamIds.length >= MAX_LOBBY_PLAYERS) return;
        const level =
          typeof player.game_skill_level === 'number' &&
          Number.isFinite(player.game_skill_level)
            ? player.game_skill_level
            : null;
        steamIds.push(id);
        metaBySteamId.set(id, { faceitLevel: level, teamName });
      });
    });
    return { steamIds, metaBySteamId };
  } catch {
    return null;
  }
}

const VERDICT_SORT_RANK: Record<string, number> = {
  highlySuspect: 4,
  suspect: 3,
  inconclusive: 2,
  innocent: 1,
  veryTrusted: 0,
};

function sortPriority(player: LobbyPlayerResult): number {
  if (player.vacBanned || player.gameBans > 0) return 1000;
  const verdictRank = player.verdict
    ? (VERDICT_SORT_RANK[player.verdict.outcome] ?? 0)
    : -1;
  if (verdictRank >= 3) return 500 + verdictRank;
  if (player.accountAgeYears !== null && player.accountAgeYears < 1) {
    return 250;
  }
  return verdictRank >= 0 ? verdictRank : -1;
}

async function resolveSelfDeclaredCity(
  summary: RawSteamSummary,
): Promise<LobbyTopCity | null> {
  const countryCode = normalizeCountryCode(summary.loccountrycode);
  const stateCode =
    typeof summary.locstatecode === 'string' && summary.locstatecode.trim()
      ? summary.locstatecode.trim()
      : undefined;
  const cityId =
    summary.loccityid !== undefined && summary.loccityid !== null
      ? String(summary.loccityid).trim()
      : undefined;
  if (!countryCode || !stateCode || !cityId) return null;

  const details = await getLocationDetails(countryCode, stateCode, cityId);
  if (!details.city?.name) return null;

  return {
    cityName: details.city.name,
    stateName: details.state?.name ?? null,
    countryName: details.country?.name ?? null,
    countryCode: normalizeCountryCode(details.country?.code ?? countryCode),
    probability: 100,
  };
}

async function resolveVanityUrl(
  vanity: string,
  apiKey: string,
): Promise<string | null> {
  try {
    const res = await withTimeout(
      fetch(
        `https://api.steampowered.com/ISteamUser/ResolveVanityURL/v0001/?key=${encodeURIComponent(apiKey)}&vanityurl=${encodeURIComponent(vanity)}`,
        { cache: 'no-store' },
      ),
      'lobby:ResolveVanityURL',
      4000,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      response?: { success?: number; steamid?: string };
    };
    const id = data?.response?.steamid;
    return data?.response?.success === 1 && isSteamId64(id) ? id : null;
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  if (req.method !== 'POST') {
    return errorResponse('Method not allowed.', 405, 'METHOD_NOT_ALLOWED');
  }

  if (lobbyRateLimiter.isRateLimited(getRequestIp(req))) {
    return errorResponse(
      'Too many requests. Try again later.',
      429,
      'RATE_LIMITED',
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse('Malformed JSON body.', 400, 'INVALID_REQUEST');
  }

  const rawInput =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>).input
      : undefined;
  if (typeof rawInput !== 'string' || rawInput.length > 20_000) {
    return errorResponse('Invalid lobby input.', 400, 'INVALID_REQUEST');
  }

  const { targets, truncatedCount } = parseLobbyInput(rawInput);
  const faceitMatchId = targets.length === 0 ? extractFaceitMatchId(rawInput) : null;

  if (targets.length === 0 && !faceitMatchId) {
    if (isOfficialValveStatusWithoutIds(rawInput)) {
      return errorResponse(
        'Valve removed player SteamIDs from the CS2 status command on official servers.',
        400,
        'VALVE_STATUS_NO_IDS',
      );
    }
    return errorResponse(
      'No valid Steam profiles or IDs found in input.',
      400,
      'INVALID_REQUEST',
    );
  }

  const apiKey = getSteamApiKey();
  if (!apiKey) {
    return errorResponse(
      'Steam API key is not configured.',
      503,
      'UPSTREAM_ERROR',
    );
  }

  try {
    const resolvedIds: string[] = [];
    const unresolved: string[] = [];
    const seenIds = new Set<string>();
    let faceitMetaBySteamId = new Map<string, FaceitMatchPlayerMeta>();

    if (faceitMatchId) {
      const faceitApiKey = process.env.FACEIT_API_KEY?.trim() ?? '';
      if (!faceitApiKey) {
        return errorResponse(
          'FACEIT room lookup is currently unavailable.',
          503,
          'UPSTREAM_ERROR',
        );
      }
      const matchData = await fetchFaceitMatchPlayers(
        faceitMatchId,
        faceitApiKey,
      );
      if (!matchData || matchData.steamIds.length === 0) {
        return errorResponse(
          'Could not find players for that FACEIT match room.',
          404,
          'FACEIT_MATCH_NOT_FOUND',
        );
      }
      faceitMetaBySteamId = matchData.metaBySteamId;
      matchData.steamIds.forEach((id) => {
        if (!seenIds.has(id)) {
          seenIds.add(id);
          resolvedIds.push(id);
        }
      });
    }

    const vanityTargets = targets.filter((t) => t.type === 'vanity');
    const directTargets = targets.filter((t) => t.type === 'steamId64');

    directTargets.forEach((t) => {
      if (!seenIds.has(t.value)) {
        seenIds.add(t.value);
        resolvedIds.push(t.value);
      }
    });

    if (vanityTargets.length > 0) {
      const vanityResults = await Promise.all(
        vanityTargets.map(async (t) => ({
          vanity: t.value,
          steamId: await resolveVanityUrl(t.value, apiKey),
        })),
      );
      vanityResults.forEach(({ vanity, steamId }) => {
        if (steamId && !seenIds.has(steamId)) {
          seenIds.add(steamId);
          resolvedIds.push(steamId);
        } else if (!steamId) {
          unresolved.push(vanity);
        }
      });
    }

    if (resolvedIds.length === 0) {
      return NextResponse.json(
        { players: [], unresolved, truncatedCount },
        { status: 200 },
      );
    }

    const idsParam = resolvedIds.join(',');
    const [summaryRes, bansRes, verdictsMap, enrichmentMap] = await Promise.all([
      withTimeout(
        fetch(
          `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${encodeURIComponent(apiKey)}&steamids=${idsParam}`,
          { cache: 'no-store' },
        ),
        'lobby:GetPlayerSummaries',
        STEAM_TIMEOUT_MS,
      ),
      withTimeout(
        fetch(
          `https://api.steampowered.com/ISteamUser/GetPlayerBans/v1/?key=${encodeURIComponent(apiKey)}&steamids=${idsParam}`,
          { cache: 'no-store' },
        ),
        'lobby:GetPlayerBans',
        STEAM_TIMEOUT_MS,
      ),
      withTimeout(
        getVerifiedCheaterVerdictsBatch(resolvedIds),
        'lobby:verdictsBatch',
        VERDICTS_TIMEOUT_MS,
      ).catch(() => new Map<string, VerifiedCheaterVerdict>()),
      withTimeout(
        getLobbyEnrichmentBatch(resolvedIds),
        'lobby:enrichmentBatch',
        VERDICTS_TIMEOUT_MS,
      ).catch(() => new Map<string, LobbyEnrichment>()),
    ]);

    if (!summaryRes.ok || !bansRes.ok) {
      return errorResponse(
        'Steam API returned an error while scanning the lobby.',
        502,
        'UPSTREAM_ERROR',
      );
    }

    const summaryJson = (await summaryRes.json()) as {
      response?: { players?: RawSteamSummary[] };
    };
    const bansJson = (await bansRes.json()) as {
      players?: RawSteamBan[];
    };

    const summaryMap = new Map<string, RawSteamSummary>();
    (summaryJson?.response?.players ?? []).forEach((p) => {
      if (typeof p.steamid === 'string') summaryMap.set(p.steamid, p);
    });

    const banMap = new Map<string, RawSteamBan>();
    (bansJson?.players ?? []).forEach((b) => {
      if (typeof b.SteamId === 'string') banMap.set(b.SteamId, b);
    });

    const nowMs = Date.now();
    const players: LobbyPlayerResult[] = await Promise.all(
      resolvedIds
        .filter((id) => summaryMap.has(id))
        .map(async (steamId) => {
          const s = summaryMap.get(steamId)!;
          const b = banMap.get(steamId);
          const createdSec =
            typeof s.timecreated === 'number' && Number.isFinite(s.timecreated)
              ? s.timecreated
              : null;
          const accountCreatedAt = createdSec
            ? new Date(createdSec * 1000).toISOString()
            : null;
          const accountAgeYears = createdSec
            ? Math.max(
                0,
                Math.floor(((nowMs - createdSec * 1000) / (365.25 * 86_400_000)) * 10) /
                  10,
              )
            : null;
          const vacBans =
            typeof b?.NumberOfVACBans === 'number' ? b.NumberOfVACBans : 0;
          const gameBans =
            typeof b?.NumberOfGameBans === 'number' ? b.NumberOfGameBans : 0;
          const daysSinceLastBan =
            typeof b?.DaysSinceLastBan === 'number' ? b.DaysSinceLastBan : 0;
          const economyBan =
            typeof b?.EconomyBan === 'string' && b.EconomyBan !== 'none'
              ? b.EconomyBan
              : null;

          const faceitMeta = faceitMetaBySteamId.get(steamId);
          const enrichment = enrichmentMap.get(steamId);
          const topCity =
            enrichment?.topCity ?? (await resolveSelfDeclaredCity(s));
          return {
            steamId,
            nickname:
              sanitizeSteamNickname(s.personaname, { stripBrackets: false }) ??
              steamId,
            avatarUrl:
              typeof s.avatarmedium === 'string' && s.avatarmedium.length > 0
                ? s.avatarmedium
                : null,
            countryCode: normalizeCountryCode(s.loccountrycode),
            accountCreatedAt,
            accountAgeYears,
            isPublic: s.communityvisibilitystate === 3,
            vacBanned: b?.VACBanned === true || vacBans > 0,
            vacBans,
            gameBans,
            daysSinceLastBan,
            economyBan,
            verdict: verdictsMap.get(steamId) ?? null,
            gcName: enrichment?.gcName ?? null,
            realName: sanitizeSteamNickname(s.realname, {
              stripBrackets: false,
            }),
            topCity,
            faceitLevel: faceitMeta?.faceitLevel ?? null,
            teamName: faceitMeta?.teamName ?? null,
          };
        }),
    );

    players.sort((a, b) => {
      const diff = sortPriority(b) - sortPriority(a);
      if (diff !== 0) return diff;
      if (a.accountAgeYears !== null && b.accountAgeYears !== null) {
        return a.accountAgeYears - b.accountAgeYears;
      }
      return 0;
    });

    return NextResponse.json(
      { players, unresolved, truncatedCount },
      { status: 200 },
    );
  } catch (error) {
    logRouteError('lobby', error);
    return errorResponse(
      'Internal server error while scanning the lobby.',
      500,
      'INTERNAL_ERROR',
    );
  }
}
