import calcBansWeight, { MAX_EXPONENT } from './calcBansWeight';

describe('calcBansWeight', () => {
  it('returns 1 when the friend has no bans', () => {
    expect(
      calcBansWeight(
        {
          vacBans: 0,
          gameBans: 0,
          economyBan: 'none',
          communityBanned: false,
        },
        5,
      ),
    ).toBe(1);
  });

  it('computes 3 ** ((vac + game + econ + community) * count) for normal inputs', () => {
    expect(
      calcBansWeight(
        {
          vacBans: 1,
          gameBans: 1,
          economyBan: 'probation',
          communityBanned: true,
        },
        2,
      ),
    ).toBe(3 ** 8);
  });

  it('does not treat undefined or null economyBan as a ban', () => {
    expect(
      calcBansWeight(
        {
          vacBans: 0,
          gameBans: 0,
          economyBan: undefined,
          communityBanned: false,
        },
        10,
      ),
    ).toBe(1);

    expect(
      calcBansWeight(
        {
          vacBans: 0,
          gameBans: 0,
          economyBan: null,
          communityBanned: false,
        },
        10,
      ),
    ).toBe(1);
  });

  it('clamps the exponent at MAX_EXPONENT so output is always finite (never Infinity)', () => {
    const result = calcBansWeight(
      {
        vacBans: 10,
        gameBans: 10,
        economyBan: 'banned',
        communityBanned: true,
      },
      100,
    );

    expect(Number.isFinite(result)).toBe(true);
    expect(result).toBe(3 ** MAX_EXPONENT);
  });
});
