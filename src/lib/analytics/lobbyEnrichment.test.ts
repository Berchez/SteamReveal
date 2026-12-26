import {
  getLobbyEnrichmentBatch,
  parseLobbyTopCityRow,
} from './db';
import { SHOW_MAP_MIN_PROBABILITY } from '../locationThreshold';

const mockBatch = jest.fn();
const mockExecute = jest.fn();

jest.mock('@libsql/client', () => ({
  createClient: () => ({
    execute: (...args: unknown[]) => mockExecute(...args),
    batch: (...args: unknown[]) => mockBatch(...args),
  }),
}));

describe('parseLobbyTopCityRow', () => {
  it('accepts a valid city row at or above SHOW_MAP_MIN_PROBABILITY', () => {
    const parsed = parseLobbyTopCityRow(
      JSON.stringify({
        cityName: 'Curitiba',
        stateName: 'Paraná',
        countryName: 'Brazil',
        countryCode: 'br',
      }),
      SHOW_MAP_MIN_PROBABILITY,
    );
    expect(parsed).toEqual({
      cityName: 'Curitiba',
      stateName: 'Paraná',
      countryName: 'Brazil',
      countryCode: 'BR',
      probability: SHOW_MAP_MIN_PROBABILITY,
    });
  });

  it('rejects rows below SHOW_MAP_MIN_PROBABILITY, country-only, or malformed JSON', () => {
    expect(
      parseLobbyTopCityRow(
        JSON.stringify({ cityName: 'Curitiba', countryCode: 'BR' }),
        SHOW_MAP_MIN_PROBABILITY - 0.1,
      ),
    ).toBeNull();
    expect(
      parseLobbyTopCityRow(
        JSON.stringify({ countryName: 'Brazil', countryCode: 'BR' }),
        88,
      ),
    ).toBeNull();
    expect(parseLobbyTopCityRow('{not-json', 90)).toBeNull();
    expect(parseLobbyTopCityRow(JSON.stringify({ cityName: 'SP' }), 120)).toBeNull();
  });
});

describe('getLobbyEnrichmentBatch', () => {
  const origDbUrl = process.env.DATABASE_URL;
  const origDbToken = process.env.DATABASE_TOKEN;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.DATABASE_URL = 'libsql://example.turso.io';
    process.env.DATABASE_TOKEN = 'fake-token';
    mockExecute.mockResolvedValue({ rows: [] });
  });

  afterAll(() => {
    if (origDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = origDbUrl;
    if (origDbToken === undefined) delete process.env.DATABASE_TOKEN;
    else process.env.DATABASE_TOKEN = origDbToken;
  });

  it('returns the newest non-empty gc_name and highest-probability city per SteamID64', async () => {
    const id1 = '76561198000000001';
    const id2 = '76561198000000002';
    mockBatch.mockResolvedValueOnce([
      {
        rows: [
          { steam_id: id1, gc_name: 'Newest Name' },
          { steam_id: id1, gc_name: 'Older Name' },
        ],
      },
      {
        rows: [
          {
            steam_id: id1,
            location: JSON.stringify({
              countryName: 'Brazil',
              countryCode: 'BR',
            }),
            probability: 90,
          },
          {
            steam_id: id1,
            location: JSON.stringify({
              cityName: 'Porto Alegre',
              stateName: 'RS',
              countryName: 'Brazil',
              countryCode: 'BR',
            }),
            probability: 72,
          },
          {
            steam_id: id2,
            location: JSON.stringify({
              cityName: 'Recife',
              stateName: 'PE',
              countryName: 'Brazil',
              countryCode: 'BR',
            }),
            probability: 55,
          },
        ],
      },
    ]);

    const result = await getLobbyEnrichmentBatch([id1, id2, 'invalid-id']);
    expect(result.get(id1)).toEqual({
      gcName: 'Newest Name',
      topCity: {
        cityName: 'Porto Alegre',
        stateName: 'RS',
        countryName: 'Brazil',
        countryCode: 'BR',
        probability: 72,
      },
    });
    expect(result.get(id2)).toEqual({
      gcName: null,
      topCity: null,
    });
    expect(mockBatch).toHaveBeenCalledTimes(1);
  });

  it('returns empty Map when DATABASE_URL is unset or no valid IDs exist', async () => {
    expect(await getLobbyEnrichmentBatch(['not-a-steam-id'])).toEqual(new Map());
    delete process.env.DATABASE_URL;
    expect(await getLobbyEnrichmentBatch(['76561198000000001'])).toEqual(
      new Map(),
    );
    expect(mockBatch).not.toHaveBeenCalled();
  });
});
