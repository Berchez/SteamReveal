import axios from 'axios';
import { CsStats, LeetifyLegacyProfile } from '@/@types/csStatsTypes';
import { calculateWinrateFromGames, normalize, sharedHeaders } from './helpers';

const LEETIFY_LEGACY_BASE = 'https://api.cs-prod.leetify.com';
const LEETIFY_TIMEOUT_MS = 8000;

const fetchLegacyProfile = async (
  target: string,
): Promise<Partial<CsStats> | null> => {
  try {
    const { data } = await axios.get<LeetifyLegacyProfile>(
      `${LEETIFY_LEGACY_BASE}/api/profile/id/${target}`,
      { headers: sharedHeaders, timeout: LEETIFY_TIMEOUT_MS },
    );

    if (!data) return null;

    const games = Array.isArray(data.games) ? data.games : [];

    // ── Aggregate game-level stats safely using reduce ──────────
    const { totalKills, totalDeaths, totalRounds } = games.reduce(
      (acc, game) => {
        if (!game || typeof game !== 'object') {
          return acc;
        }

        const rawKills = Number(game.kills ?? 0);
        const rawDeaths = Number(game.deaths ?? 0);
        const kills = Number.isFinite(rawKills) ? rawKills : 0;
        const deaths = Number.isFinite(rawDeaths) ? rawDeaths : 0;

        let rounds = 0;
        if (Array.isArray(game.scores) && game.scores.length === 2) {
          const scoreA = Number(game.scores[0] ?? 0);
          const scoreB = Number(game.scores[1] ?? 0);
          if (Number.isFinite(scoreA) && Number.isFinite(scoreB)) {
            rounds = scoreA + scoreB;
          }
        }

        return {
          totalKills: acc.totalKills + kills,
          totalDeaths: acc.totalDeaths + deaths,
          totalRounds: acc.totalRounds + rounds,
        };
      },
      { totalKills: 0, totalDeaths: 0, totalRounds: 0 },
    );

    let kd = '';

    if (totalDeaths > 0) {
      const ratio = totalKills / totalDeaths;
      kd = Number.isFinite(ratio) ? ratio.toFixed(2) : '';
    } else if (totalKills > 0 && Number.isFinite(totalKills)) {
      kd = totalKills.toFixed(2);
    }

    const kpr = totalRounds > 0 ? totalKills / totalRounds : Number.NaN;
    const killsPerRound = Number.isFinite(kpr) ? kpr.toFixed(2) : '';

    const rawLeetify = data.recentGameRatings?.leetify;
    const leetifyScaled =
      rawLeetify != null && Number.isFinite(Number(rawLeetify))
        ? Number(rawLeetify) * 100
        : undefined;

    const rawGamesPlayed = data.recentGameRatings?.gamesPlayed;
    const totalMatches =
      rawGamesPlayed != null && Number.isFinite(Number(rawGamesPlayed))
        ? Number(rawGamesPlayed)
        : games.length;

    return {
      leetifyRating: normalize(leetifyScaled),
      totalMatches: normalize(totalMatches),
      winrate: normalize(calculateWinrateFromGames(games)),
      kd: normalize(kd),
      killsPerRound: normalize(killsPerRound),
    };
  } catch {
    return null;
  }
};

export default fetchLegacyProfile;
