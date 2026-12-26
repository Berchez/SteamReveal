export const MAX_EXPONENT = 600;

const calcBansWeight = (
  bansInfo: {
    vacBans?: number;
    gameBans?: number;
    economyBan?: string | null;
    communityBanned?: boolean;
  },
  closeFriendCount: number,
): number => {
  const vac =
    typeof bansInfo.vacBans === 'number' && Number.isFinite(bansInfo.vacBans)
      ? Math.max(0, bansInfo.vacBans)
      : 0;
  const game =
    typeof bansInfo.gameBans === 'number' && Number.isFinite(bansInfo.gameBans)
      ? Math.max(0, bansInfo.gameBans)
      : 0;
  const econ =
    typeof bansInfo.economyBan === 'string' && bansInfo.economyBan !== 'none'
      ? 1
      : 0;
  const community = bansInfo.communityBanned ? 1 : 0;
  const safeCount =
    typeof closeFriendCount === 'number' && Number.isFinite(closeFriendCount)
      ? Math.max(0, closeFriendCount)
      : 0;

  const exponent = Math.min((vac + game + econ + community) * safeCount, MAX_EXPONENT);
  const weight = 3 ** exponent;

  return Number.isFinite(weight) ? weight : 3 ** MAX_EXPONENT;
};

export default calcBansWeight;
