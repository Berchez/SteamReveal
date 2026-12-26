import getPlayerProfile from '@/lib/getPlayerProfile';
import getSteamIdentity from '@/lib/getSteamIdentity';
import { isSteamId64 } from '@/lib/steamId';

export interface OgPlayerIdentity {
  steamId: string;
  nickname: string;
  avatarUrl: string | null;
}

/**
 * Lightweight identity resolver for OpenGraph image generation:
 * - For 17-digit SteamID64s, uses getSteamIdentity (10-min TTL memo, zero
 *   getUserOwnedGames calls).
 * - For non-17-digit vanity slugs, falls back to getPlayerProfile.
 * Never throws; returns null on any failure.
 */
export default async function resolveOgPlayerIdentity(
  steamIdOrVanity: string,
): Promise<OgPlayerIdentity | null> {
  if (!steamIdOrVanity) return null;
  try {
    if (isSteamId64(steamIdOrVanity)) {
      const identity = await getSteamIdentity(steamIdOrVanity);
      if (!identity) return null;
      return {
        steamId: steamIdOrVanity,
        nickname: identity.nickname,
        avatarUrl: identity.avatarFullUrl ?? identity.avatarUrl ?? null,
      };
    }

    const profile = await getPlayerProfile(steamIdOrVanity);
    if (!profile || !profile.steamID) return null;
    return {
      steamId: profile.steamID,
      nickname: profile.nickname || profile.steamID,
      avatarUrl: profile.avatar?.large ?? null,
    };
  } catch {
    return null;
  }
}
