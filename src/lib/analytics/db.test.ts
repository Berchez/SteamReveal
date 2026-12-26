/**
 * @jest-environment node
 *
 * The mocked @libsql/client is fully offline (createClient/buildMockClient),
 * but the node env matches the production runtime and keeps this file
 * consistent with db.integration.test.ts, which needs it for file::memory:.
 */

// The factory is hoisted, but jest allows referencing variables that start
// with `mock` — keeping the SAME jest.fn() across jest.resetModules() so the
// test's setup (mockReturnValue) is still bound after a fresh require of ./db.
const mockCreateClient = jest.fn();

jest.mock('@libsql/client', () => ({
  createClient: mockCreateClient,
}));

const mockExecute = jest.fn().mockResolvedValue({ rows: [] });
const mockBatch = jest.fn().mockResolvedValue({});
const mockClose = jest.fn();

function buildMockClient(): void {
  mockCreateClient.mockReturnValue({
    execute: mockExecute,
    batch: mockBatch,
    close: mockClose,
  } as never);
}

describe('analytics db DAL', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.resetModules();
    mockCreateClient.mockClear();
    mockExecute.mockClear();
    mockBatch.mockClear();
    mockClose.mockClear();
    buildMockClient();
    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    process.env.DATABASE_TOKEN = 'secret-token';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  const newSearchInput = {
    profile: { steamId: '76561198000000000', cityId: 2786 },
    friends: [],
    isCSActive: true,
    durationMs: 500,
  };

  it('creates a single client when calls race during cold start', async () => {
    const { recordSearch } = require('./db');

    await Promise.all([
      recordSearch(newSearchInput),
      recordSearch({ ...newSearchInput, profile: { steamId: '9'.repeat(17) } }),
    ]);

    expect(mockCreateClient).toHaveBeenCalledTimes(1);
    expect(mockExecute).toHaveBeenCalledWith('PRAGMA foreign_keys = ON');
    expect(mockBatch).toHaveBeenCalledTimes(2);
  });

  it('retries after a failed first connection attempt', async () => {
    delete process.env.DATABASE_URL;
    const { recordSearch } = require('./db');

    await expect(recordSearch(newSearchInput)).rejects.toThrow(
      'DATABASE_URL is missing',
    );

    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    const record = await recordSearch(newSearchInput);

    expect(record.id).toBeTruthy();
    expect(record.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    // The failed call never reached createClient; the retry creates it once.
    expect(mockCreateClient).toHaveBeenCalledTimes(1);
  });

  it('drops the memoized client after a connection-level failure so the next call reconnects', async () => {
    const { recordSearch } = require('./db');
    await recordSearch(newSearchInput);

    mockBatch.mockRejectedValueOnce(new Error('The session is closed'));
    await expect(recordSearch(newSearchInput)).rejects.toThrow(
      'session is closed',
    );

    // The dead client must not be reused: the next call rebuilds it.
    await recordSearch(newSearchInput);
    expect(mockCreateClient).toHaveBeenCalledTimes(2);
  });

  it('keeps reusing the memoized client on ordinary DB errors (no reconnect)', async () => {
    const { recordSearch } = require('./db');
    await recordSearch(newSearchInput);

    mockBatch.mockRejectedValueOnce(new Error('db down'));
    await expect(recordSearch(newSearchInput)).rejects.toThrow('db down');

    mockBatch.mockResolvedValue({});
    await recordSearch(newSearchInput);
    // A generic failure is not a transport error — the client stays cached.
    expect(mockCreateClient).toHaveBeenCalledTimes(1);
  });

  it('coerces a numeric cityId to TEXT and encodes booleans', async () => {
    const { recordSearch } = require('./db');
    await recordSearch(newSearchInput);

    const profileStatement = mockBatch.mock.calls[0][0].find(
      (statement: { sql: string }) =>
        statement.sql.includes('INSERT INTO profiles'),
    );

    expect(profileStatement).toBeDefined();
    expect(profileStatement.args).toEqual(
      expect.arrayContaining(['76561198000000000', null, null, '2786', 1, 500]),
    );
  });

  it('writes guest searches column-less (no migration-order dependency)', async () => {
    // Null searcher can never stick, so guests skip the column
    // unconditionally: a pre-020 deploy records guest searches in ONE
    // batch instead of fail+retry.
    const { recordSearch } = require('./db');

    const record = await recordSearch(newSearchInput);

    expect(record.searcherSteamId).toBeNull();
    expect(mockBatch).toHaveBeenCalledTimes(1);
    const root = mockBatch.mock.calls[0][0].find(
      (statement: { sql: string }) =>
        statement.sql.includes('INSERT INTO searches'),
    );
    expect(root.sql).not.toContain('searcher_steam_id');
    expect(root.args).toHaveLength(2);
  });

  it('keeps null cityId null when absent', async () => {    const { recordSearch } = require('./db');
    await recordSearch({
      profile: { steamId: '76561198000000000' },
      friends: [],
    });

    const profileStatement = mockBatch.mock.calls[0][0].find(
      (statement: { sql: string }) =>
        statement.sql.includes('INSERT INTO profiles'),
    );

    expect(profileStatement.args).toContain(null);
    expect(profileStatement.args).not.toContain('null');
  });

  it('surfaces a db:migrate hint instead of a raw "no such table"', async () => {
    mockBatch.mockRejectedValueOnce(new Error('no such table: searches'));
    const { recordSearch } = require('./db');

    await expect(recordSearch(newSearchInput)).rejects.toThrow(
      'Analytics database schema is missing — run `pnpm run db:migrate` first.',
    );
  });

  it('hints db:migrate on "has no column named" drift (Sep 2026 incident shape)', async () => {
    // The Sep 2026 prod drift ("table search_meta has no column named
    // friends_visibility") matches NEITHER "no such table" NOR "no such
    // column" — without this arm the raw SQLite error propagates with no
    // pointer at the fix.
    mockBatch.mockRejectedValueOnce(
      new Error(
        'SQLITE_UNKNOWN: SQLite error: table search_meta has no column named friends_visibility',
      ),
    );
    const { recordSearch } = require('./db');

    await expect(recordSearch(newSearchInput)).rejects.toThrow(
      'Analytics database schema is missing — run `pnpm run db:migrate` first.',
    );
  });

  it('hints db:migrate when attachCheaterProbability hits a missing schema', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] }); // PRAGMA foreign_keys
    mockExecute.mockRejectedValueOnce(new Error('no such table: searches'));
    const { attachCheaterProbability } = require('./db');

    await expect(
      attachCheaterProbability('some-search-id', {
        score: 1,
        bannedFriendsCount: null,
        computedAt: '2026-09-05T00:00:00.000Z',
      }),
    ).rejects.toThrow(/db:migrate/);
  });

  it('records anonymously when searches lacks searcher_steam_id (020 pending)', async () => {
    // First batch fails on the missing column, retry (anonymous) succeeds.
    mockBatch.mockRejectedValueOnce(
      new Error('table searches has no column named: searcher_steam_id'),
    );
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { recordSearch } = require('./db');

    const record = await recordSearch({
      ...newSearchInput,
      searcherSteamId: '76561198000000001',
    });

    expect(record.searcherSteamId).toBeNull();
    expect(mockBatch).toHaveBeenCalledTimes(2);
    // The retried batch carries the column-less searches INSERT (2 args);
    // search_meta never had the column, so it needs no variant.
    const retryStatements = mockBatch.mock.calls[1][0];
    const retryRoot = retryStatements.find(
      (statement: { sql: string }) =>
        statement.sql.includes('INSERT INTO searches'),
    );
    expect(retryRoot.sql).not.toContain('searcher_steam_id');
    expect(retryRoot.args).toHaveLength(2);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/db:migrate/);

    // A second 020-pending window in the same process stays silent
    // (warn-once), and the test seam re-arms it.
    const { resetMissingSearcherColumnWarnForTests } = require('./db');
    mockBatch.mockRejectedValueOnce(
      new Error('table searches has no column named: searcher_steam_id'),
    );
    await recordSearch({
      ...newSearchInput,
      searcherSteamId: '76561198000000001',
    });
    expect(warnSpy).toHaveBeenCalledTimes(1);

    resetMissingSearcherColumnWarnForTests();
    mockBatch.mockRejectedValueOnce(
      new Error('table searches has no column named: searcher_steam_id'),
    );
    await recordSearch({
      ...newSearchInput,
      searcherSteamId: '76561198000000001',
    });
    expect(warnSpy).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it('rethrows non-column errors instead of falling back to anonymous', async () => {
    mockBatch.mockRejectedValueOnce(new Error('db down'));
    const { recordSearch } = require('./db');

    await expect(
      recordSearch({ ...newSearchInput, searcherSteamId: '76561198000000001' }),
    ).rejects.toThrow('db down');
    expect(mockBatch).toHaveBeenCalledTimes(1);
  });

  it('rethrows column-mentioning errors that are not schema-missing', async () => {
    // Names the column but is NOT a pending migration (constraint
    // failure): falling back to anonymous would silently mis-record.
    mockBatch.mockRejectedValueOnce(
      new Error('SQLITE_CONSTRAINT: CHECK failed: searcher_steam_id IS NULL'),
    );
    const { recordSearch } = require('./db');

    await expect(
      recordSearch({ ...newSearchInput, searcherSteamId: '76561198000000001' }),
    ).rejects.toThrow('CHECK failed');
    expect(mockBatch).toHaveBeenCalledTimes(1);
  });

  it('skips the doomed first batch while the 020 miss is cached', async () => {
    // First call pays fail+retry and arms the 60s miss cache; the next
    // call goes column-less directly (half the write cost, same
    // anonymous result).
    mockBatch.mockRejectedValueOnce(
      new Error('table searches has no column named: searcher_steam_id'),
    );
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { recordSearch } = require('./db');
    const input = {
      ...newSearchInput,
      searcherSteamId: '76561198000000001',
    };

    await expect(recordSearch(input)).resolves.toMatchObject({
      searcherSteamId: null,
    });
    expect(mockBatch).toHaveBeenCalledTimes(2);

    await expect(recordSearch(input)).resolves.toMatchObject({
      searcherSteamId: null,
    });
    expect(mockBatch).toHaveBeenCalledTimes(3);
    const directRoot = mockBatch.mock.calls[2][0].find(
      (statement: { sql: string }) =>
        statement.sql.includes('INSERT INTO searches'),
    );
    expect(directRoot.sql).not.toContain('searcher_steam_id');
    // One loud warn for the whole window, not one per call.
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  it('re-probes with the column after the miss TTL expires', async () => {
    // Migration landing mid-window must heal by itself: past the TTL
    // the full attempt runs again (and re-arms the cache on failure).
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000_000);
    mockBatch.mockRejectedValueOnce(
      new Error('table searches has no column named: searcher_steam_id'),
    );
    const { recordSearch } = require('./db');
    const input = {
      ...newSearchInput,
      searcherSteamId: '76561198000000001',
    };

    await recordSearch(input);
    expect(mockBatch).toHaveBeenCalledTimes(2);

    nowSpy.mockReturnValue(1_000_000 + 61_000);
    mockBatch.mockRejectedValueOnce(
      new Error('table searches has no column named: searcher_steam_id'),
    );
    await recordSearch(input);
    // Full attempt again (fails) + anonymous retry.
    expect(mockBatch).toHaveBeenCalledTimes(4);
    nowSpy.mockRestore();
  });

  it('normalizes searcherSteamId once: malformed degrades to null everywhere', async () => {
    const { recordSearch } = require('./db');

    const record = await recordSearch({
      ...newSearchInput,
      searcherSteamId: 'not-a-steam-id',
    });

    expect(record.searcherSteamId).toBeNull();
    // Normalized null takes the guest (column-less) path: anonymous in
    // one batch, never a corrupt id.
    const root = mockBatch.mock.calls[0][0].find(
      (statement: { sql: string }) =>
        statement.sql.includes('INSERT INTO searches'),
    );
    expect(root.sql).not.toContain('searcher_steam_id');
    expect(root.args).toHaveLength(2);
  });

  it('stores a valid searcherSteamId unchanged', async () => {
    const { recordSearch } = require('./db');

    const record = await recordSearch({
      ...newSearchInput,
      searcherSteamId: '76561198000000001',
    });

    expect(record.searcherSteamId).toBe('76561198000000001');
    const root = mockBatch.mock.calls[0][0].find(
      (statement: { sql: string }) =>
        statement.sql.includes('INSERT INTO searches'),
    );
    // Atomic attribution: the id rides as the footprint-subquery arg on
    // the searches row (resolves to the id only with a live ACCOUNTS
    // row, else NULL — same transaction, no pre-check round-trip, no
    // TOCTOU). search_meta carries no searcher column at all.
    expect(root.sql).toContain(
      'SELECT steam_id FROM accounts WHERE steam_id = ?',
    );
    expect(root.args[root.args.length - 1]).toBe('76561198000000001');
  });
});

describe('attachFriendGcNames backfill', () => {
  beforeEach(() => {
    jest.resetModules();
    // reset (not clear) to drop any mockResolvedValueOnce queue leaked by
    // other describes; defaults are restored below.
    mockCreateClient.mockReset();
    mockExecute.mockReset();
    mockBatch.mockReset();
    mockClose.mockReset();
    buildMockClient();
    // Every execute resolves empty by default (PRAGMA + the exists SELECT).
    mockExecute.mockResolvedValue({ rows: [] });
    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    process.env.DATABASE_TOKEN = 'secret-token';
  });

  it('reports a missing search as searchExists:false without touching batch', async () => {
    const { attachFriendGcNames } = require('./db');

    const result = await attachFriendGcNames('no-such-search', [
      { steamId: '76561198000000001', gcName: 'Alice' },
    ]);

    expect(result).toEqual({ searchExists: false, updated: 0 });
    expect(mockBatch).not.toHaveBeenCalled();
  });

  it('updates one row per valid entry and sums rowsAffected', async () => {
    // PRAGMA resolve → exists-SELECT finds the search → batch UPDATEs.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [{}] });
    mockBatch.mockResolvedValue([{ rowsAffected: 1 }, { rowsAffected: 2 }]);

    const { attachFriendGcNames } = require('./db');

    const result = await attachFriendGcNames('search-id', [
      { steamId: '76561198000000001', gcName: 'Alice' },
      { steamId: '76561198000000002', gcName: 'Bob' },
    ]);

    expect(result).toEqual({ searchExists: true, updated: 3 });
    const statements = mockBatch.mock.calls[0][0];
    expect(statements).toHaveLength(2);
    expect(statements[0]).toEqual({
      sql: 'UPDATE friends SET gc_name = ? WHERE search_id = ? AND steam_id = ?',
      args: ['Alice', 'search-id', '76561198000000001'],
    });
    expect(statements[1].args).toEqual([
      'Bob',
      'search-id',
      '76561198000000002',
    ]);
  });

  it('filters blank/oversized names and invalid steamIds before writing', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [{}] });
    mockBatch.mockResolvedValue([{ rowsAffected: 1 }]);

    const { attachFriendGcNames } = require('./db');

    const result = await attachFriendGcNames('search-id', [
      { steamId: '76561198000000001', gcName: 'Ok' },
      { steamId: '76561198000000002', gcName: '   ' },
      { steamId: 'short', gcName: 'No' },
      { steamId: '76561198000000003', gcName: 'x'.repeat(2001) },
      { steamId: '76561198000000004', gcName: null as unknown as string },
      null as unknown as { steamId: string; gcName: string },
    ]);

    expect(result).toEqual({ searchExists: true, updated: 1 });
    const statements = mockBatch.mock.calls[0][0];
    expect(statements).toHaveLength(1);
    expect(statements[0].args).toEqual([
      'Ok',
      'search-id',
      '76561198000000001',
    ]);
  });

  it('treats an empty batch as a successful no-op', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [{}] });

    const { attachFriendGcNames } = require('./db');

    const result = await attachFriendGcNames('search-id', [
      { steamId: '76561198000000001', gcName: '   ' },
    ]);

    expect(result).toEqual({ searchExists: true, updated: 0 });
    expect(mockBatch).not.toHaveBeenCalled();
  });

  it('hints db:migrate when the backfill hits a missing schema', async () => {
    // First call is the PRAGMA during client init; reject the SELECT after.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockRejectedValueOnce(new Error('no such table: searches'));

    const { attachFriendGcNames } = require('./db');

    await expect(
      attachFriendGcNames('search-id', [
        { steamId: '76561198000000001', gcName: 'Alice' },
      ]),
    ).rejects.toThrow(/db:migrate/);
  });
});

describe('getSearchRecords read path', () => {
  const searchId = '1699999999999-abc123';
  const searchedAt = '2023-11-14T12:00:00.000Z';

  const searchRow = {
    id: searchId,
    searched_at: searchedAt,
    steam_id: '76561198000000000',
    steam_url: null,
    nickname: 'Nick',
    gc_name: 'GCName',
    country_code: 'BR',
    state_code: 'SP',
    city_id: '2786',
    is_cs_active: 1,
    duration_ms: 500,
    requester_locale: 'pt',
    requester_country: 'BR',
    requester_browser_language: 'pt-BR',
    device: 'desktop',
  };

  beforeEach(() => {
    // This describe lives OUTSIDE the "analytics db DAL" block above, so it
    // re-does that block's setup itself: a fresh db module (resetModules →
    // new memoized clientPromise → its PRAGMA call) and a clean Once-queue.
    jest.resetModules();
    mockCreateClient.mockClear();
    mockExecute.mockClear();
    mockBatch.mockClear();
    mockClose.mockClear();
    buildMockClient();
    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    process.env.DATABASE_TOKEN = 'secret-token';

    // getClient() punches PRAGMA foreign_keys first; getSearchRecords then
    // runs the five reads in ONE db.batch() (consistent snapshot) whose
    // result sets default to empty rows unless a test overrides a slot.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockBatch.mockResolvedValue([
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
    ]);
  });

  it('returns an empty list when the database has no searches', async () => {
    const { getSearchRecords } = require('./db');

    await expect(getSearchRecords()).resolves.toEqual([]);
  });

  it('reconstructs a bare record from the 1:1 join', async () => {
    mockBatch.mockResolvedValueOnce([
      { rows: [searchRow] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
    ]);
    const { getSearchRecords } = require('./db');

    const [record] = await getSearchRecords();

    expect(record).toEqual({
      id: searchId,
      searchedAt,
      profile: {
        steamId: '76561198000000000',
        steamUrl: null,
        nickname: 'Nick',
        gcName: 'GCName',
        countryCode: 'BR',
        stateCode: 'SP',
        cityId: '2786',
      },
      friends: [],
      friendsVisibility: null,
      gamesSnapshot: null,
      isCSActive: true,
      requesterLocale: 'pt',
      requesterCountry: 'BR',
      requesterBrowserLanguage: 'pt-BR',
      device: 'desktop',
      locationGuess: null,
      cheater: null,
      durationMs: 500,
      searcherSteamId: null,
    });
  });

  it('attaches friends, games, location guesses and the cheater result', async () => {
    mockBatch.mockResolvedValueOnce([
      { rows: [searchRow] },
      {
        rows: [
          {
            search_id: searchId,
            id: 1,
            steam_id: '76561198000001111',
            nickname: 'F1',
            gc_name: null,
            mutual_count: 3,
            probability: 87.5,
            country_code: 'US',
          },
        ],
      },
      {
        rows: [
          {
            search_id: searchId,
            id: 1,
            name: 'Counter-Strike 2',
            playtime_hours: 120.5,
          },
        ],
      },
      {
        rows: [
          {
            search_id: searchId,
            id: 1,
            location: '{"cityName":"Sao Paulo","countryCode":"BR"}',
            probability: 87.5,
          },
        ],
      },
      {
        rows: [
          {
            search_id: searchId,
            score: 72,
            banned_friends_count: 4,
            computed_at: '2023-11-14T13:00:00.000Z',
          },
        ],
      },
    ]);

    const { getSearchRecords } = require('./db');
    const [record] = await getSearchRecords();

    expect(record.friends).toEqual([
      {
        steamId: '76561198000001111',
        nickname: 'F1',
        gcName: null,
        mutualCount: 3,
        probability: 87.5,
        countryCode: 'US',
      },
    ]);
    expect(record.gamesSnapshot).toEqual([
      { name: 'Counter-Strike 2', playtimeHours: 120.5 },
    ]);
    expect(record.locationGuess).toEqual([
      {
        location: { cityName: 'Sao Paulo', countryCode: 'BR' },
        probability: 87.5,
      },
    ]);
    expect(record.cheater).toEqual({
      score: 72,
      bannedFriendsCount: 4,
      computedAt: '2023-11-14T13:00:00.000Z',
    });
  });

  it('maps is_cs_active NULL / invalid device to null instead of crashing', async () => {
    mockBatch.mockResolvedValueOnce([
      {
        rows: [
          { ...searchRow, is_cs_active: null, device: 'potato', city_id: null },
        ],
      },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
    ]);

    const { getSearchRecords } = require('./db');
    const [record] = await getSearchRecords();

    expect(record.isCSActive).toBeNull();
    expect(record.device).toBeNull();
    expect(record.profile.cityId).toBeNull();
    expect(record.cheater).toBeNull();
  });

  it('skips a corrupted location JSON row instead of breaking the dashboard', async () => {
    mockBatch.mockResolvedValueOnce([
      { rows: [searchRow] },
      { rows: [] },
      { rows: [] },
      {
        rows: [
          {
            search_id: searchId,
            id: 1,
            location: '{not-valid-json',
            probability: 87.5,
          },
        ],
      },
      { rows: [] },
    ]);

    const { getSearchRecords } = require('./db');
    const [record] = await getSearchRecords();

    expect(record.id).toBe(searchId);
    expect(record.locationGuess).toEqual([]);
    expect(record.friends).toEqual([]);
  });

  it('hints db:migrate when the read path hits a missing schema', async () => {
    mockBatch.mockRejectedValueOnce(new Error('no such table: searches'));
    const { getSearchRecords } = require('./db');

    await expect(getSearchRecords()).rejects.toThrow(/db:migrate/);
  });

  it('drops a search whose profile row is missing (LEFT JOIN null steam_id)', async () => {
    mockBatch.mockResolvedValueOnce([
      {
        rows: [
          {
            id: 'orphan-1',
            searched_at: '2026-09-04T20:00:00.000Z',
            steam_id: null,
          },
          {
            id: 'orphan-2',
            searched_at: '2026-09-04T21:00:00.000Z',
            steam_id: '',
          },
          searchRow,
        ],
      },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
    ]);

    const { getSearchRecords } = require('./db');
    const records = await getSearchRecords();

    expect(records).toHaveLength(1);
    expect(records[0].id).toBe(searchId);
    expect(records[0].profile.steamId).toBe('76561198000000000');
  });
});

describe('watch/outbox DAL (Epic 1)', () => {
  const STEAM = '76561198000000000';

  beforeEach(() => {
    jest.resetModules();
    mockCreateClient.mockReset();
    mockExecute.mockReset();
    mockBatch.mockReset();
    mockClose.mockReset();
    buildMockClient();
    // Every execute resolves empty by default (pre-check SELECTs).
    mockExecute.mockResolvedValue({ rows: [] });
    // Every test below requires a fresh ./db (module reset above), so its
    // first execute is always getClient's PRAGMA — reserve it up front so
    // per-test mockResolvedValueOnce queues line up with real statements.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    process.env.DATABASE_TOKEN = 'secret-token';
  });

  const watchRow = (overrides = {}) => ({
    steam_id: STEAM,
    status: 'pending',
    locale: null,
    requested_at: '2026-09-08T00:00:00.000Z',
    activated_at: null,
    last_notified_at: null,
    ...overrides,
  });

  it('createWatchRequest inserts pending and returns the mapped row', async () => {
    // PRAGMA placeholder comes from beforeEach; INSERT takes the default
    // empty rows, SELECT takes the row below.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [watchRow()] });

    const { createWatchRequest } = require('./db');
    const profile = await createWatchRequest(STEAM, 'pt');

    expect(profile).toEqual({
      steamId: STEAM,
      status: 'pending',
      locale: null,
      requestedAt: '2026-09-08T00:00:00.000Z',
      activatedAt: null,
      lastNotifiedAt: null,
    });
    const insert = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watched_profiles'),
    );
    expect(insert).toBeDefined();
    expect(String(insert[0]?.sql ?? insert[0])).toContain(
      'ON CONFLICT(steam_id) DO NOTHING',
    );
    expect(insert[0].args[0]).toBe(STEAM);
    expect(insert[0].args[1]).toBe('pt');
    expect(typeof insert[0].args[2]).toBe('string');
  });

  it('createWatchRequest returns the existing row untouched on duplicate (no second insert possible)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({
      rows: [
        watchRow({
          status: 'active',
          activated_at: '2026-09-08T01:00:00.000Z',
        }),
      ],
    });

    const { createWatchRequest } = require('./db');
    const profile = await createWatchRequest(STEAM);

    expect(profile.status).toBe('active');
    expect(profile.locale).toBeNull();
    const inserts = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watched_profiles'),
    );
    // Exactly one INSERT attempt (made a no-op by the constraint) + SELECT.
    expect(inserts).toHaveLength(1);
  });

  it('createWatchRequest coerces a malformed locale to null instead of failing', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [watchRow()] });

    const { createWatchRequest } = require('./db');
    await createWatchRequest(STEAM, 'pt-BR!!');

    const insert = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watched_profiles'),
    );
    expect(insert[0].args[1]).toBeNull();
  });

  it('createWatchRequest throws on invalid steamId before touching the client', async () => {
    const { createWatchRequest } = require('./db');

    await expect(createWatchRequest('short')).rejects.toThrow(/17 digits/);
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('hashConfirmToken is a stable 64-hex SHA-256 (never the token)', () => {
    const { hashConfirmToken } = require('./db');

    const first: string = hashConfirmToken('token-abc');
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(hashConfirmToken('token-abc')).toBe(first);
    expect(hashConfirmToken('token-abd')).not.toBe(first);
    expect(first).not.toContain('token-abc');
  });

  it('createAccount inserts unconfirmed and returns the mapped row', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          created_at: '2026-09-08T00:00:00.000Z',
          confirmed_at: null,
          confirm_token_hash: null,
          confirm_expires_at: null,
          locale: 'pt',
        },
      ],
    });

    const { createAccount } = require('./db');
    const account = await createAccount(STEAM, 'pt');

    expect(account).toEqual({
      steamId: STEAM,
      createdAt: '2026-09-08T00:00:00.000Z',
      confirmedAt: null,
      confirmTokenHash: null,
      confirmExpiresAt: null,
      locale: 'pt',
      lastLoginAt: null,
    });
    const insert = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO accounts'),
    );
    expect(String(insert[0]?.sql ?? insert[0])).toContain(
      'ON CONFLICT(steam_id) DO NOTHING',
    );
  });

  it('createAccount never resets confirmation on re-signup (returns row untouched)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          created_at: '2026-09-01T00:00:00.000Z',
          confirmed_at: '2026-09-02T00:00:00.000Z',
          confirm_token_hash: null,
          confirm_expires_at: null,
          locale: 'en',
        },
      ],
    });

    const { createAccount } = require('./db');
    const account = await createAccount(STEAM, 'pt');

    expect(account.confirmedAt).toBe('2026-09-02T00:00:00.000Z');
    expect(account.createdAt).toBe('2026-09-01T00:00:00.000Z');
  });

  it('createAccount stores the history-only marker for the reconnect lane', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          created_at: '2026-09-08T00:00:00.000Z',
          confirmed_at: null,
          confirm_token_hash: null,
          confirm_expires_at: null,
          locale: 'pt',
        },
      ],
    });

    const { createAccount } = require('./db');
    await createAccount(STEAM, 'pt', true);

    const insert = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO accounts'),
    );
    expect(String(insert[0]?.sql ?? insert[0])).toContain('history_only');
    expect(insert[0]?.args).toContain(1);
  });

  it('createAccount inserts without the marker when 021 is pending (fallback)', async () => {
    // Pre-migration DB: the flagged INSERT fails with a column-missing
    // error — retry marker-less (full-consent row) instead of failing
    // the signup/reconnect. Same bridge discipline as the 020 fallback
    // in recordSearch. Queue order mirrors the DAL calls (PRAGMA needs
    // no entry — like every other test in this file): flagged INSERT
    // (rejects), fallback INSERT (ignored), SELECT (the row).
    mockExecute.mockRejectedValueOnce(
      new Error('table accounts has no column named: history_only'),
    );
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          created_at: '2026-09-08T00:00:00.000Z',
          confirmed_at: null,
          confirm_token_hash: null,
          confirm_expires_at: null,
          locale: 'pt',
        },
      ],
    });

    const { createAccount } = require('./db');
    const account = await createAccount(STEAM, 'pt', true);

    expect(account.steamId).toBe(STEAM);
    const inserts = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO accounts'),
    );
    expect(inserts).toHaveLength(2);
    expect(String(inserts[0][0]?.sql ?? inserts[0][0])).toContain(
      'history_only',
    );
    expect(String(inserts[1][0]?.sql ?? inserts[1][0])).not.toContain(
      'history_only',
    );
  });

  it('recordLogin upserts (first insert, then last_login_at refresh) and maps the row', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          created_at: '2026-09-01T00:00:00.000Z',
          confirmed_at: null,
          confirm_token_hash: null,
          confirm_expires_at: null,
          locale: 'pt',
          last_login_at: '2026-09-16T00:00:00.000Z',
        },
      ],
    });

    const { recordLogin } = require('./db');
    const account = await recordLogin(STEAM, 'pt');

    expect(account).toEqual({
      steamId: STEAM,
      createdAt: '2026-09-01T00:00:00.000Z',
      confirmedAt: null,
      confirmTokenHash: null,
      confirmExpiresAt: null,
      locale: 'pt',
      lastLoginAt: '2026-09-16T00:00:00.000Z',
    });
    const insert = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO accounts'),
    );
    const sql = String(insert[0]?.sql ?? insert[0]);
    // Upsert semantics: PK conflict refreshes the audit clock + locale,
    // never resets created_at (no DO NOTHING — that would pin
    // last_login_at at the first login forever).
    expect(sql).toContain('ON CONFLICT(steam_id) DO UPDATE SET');
    expect(sql).toContain('last_login_at = excluded.last_login_at');
    expect(sql).toContain('locale = COALESCE(excluded.locale, accounts.locale)');
  });

  it('recordLogin validates before touching the client', async () => {
    const { recordLogin } = require('./db');
    await expect(recordLogin('short')).rejects.toThrow(/17 digits/);
    expect(mockExecute).not.toHaveBeenCalled();
  });

  it('ensureActiveWatch inserts fresh profiles straight to active (conditional insert, no follow-up reads)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 1 });

    const { ensureActiveWatch } = require('./db');
    const { profile, activated } = await ensureActiveWatch(STEAM, 'pt');

    expect(activated).toBe(true);
    expect(profile).toMatchObject({
      steamId: STEAM,
      status: 'active',
      locale: 'pt',
      lastNotifiedAt: null,
    });
    expect(profile.activatedAt).toBe(profile.requestedAt);
    const insert = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watched_profiles'),
    );
    // Single atomic statement: the history-only honor folds into the
    // insert (no window between a write and a compensating read/delete).
    expect(String(insert[0]?.sql ?? insert[0])).toContain(
      'WHERE NOT EXISTS',
    );
    expect(String(insert[0]?.sql ?? insert[0])).toContain('history_only = 1');
    // Winner path: the INSERT decided everything — no follow-up reads.
    // (Cold-start PRAGMA counts as a call too; asserting on statement
    // SHAPE, not raw totals, keeps this decoupled from that plumbing.)
    const selects = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0])
        .trimStart()
        .startsWith('SELECT'),
    );
    expect(selects).toHaveLength(0);
    const updates = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0])
        .trimStart()
        .startsWith('UPDATE'),
    );
    expect(updates).toHaveLength(0);
    const deletes = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0])
        .trimStart()
        .startsWith('DELETE'),
    );
    expect(deletes).toHaveLength(0);
  });

  it('ensureActiveWatch skips the insert for history-only accounts (no row, no welcome)', async () => {
    // Reconnect-lane anchor (history attribution only): the NOT EXISTS
    // arm filters the insert to zero rows, the absent-row read finds no
    // watch, and the marker read reports history_only — reported as
    // no-watch, no activation, no compensating DELETE anywhere.
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 0 });
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [{ history_only: 1 }] });

    const { ensureActiveWatch } = require('./db');
    const { profile, activated } = await ensureActiveWatch(STEAM, 'pt');

    expect(activated).toBe(false);
    expect(profile).toBeNull();
    const inserts = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watched_profiles'),
    );
    expect(inserts).toHaveLength(1);
    const deletes = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0])
        .trimStart()
        .startsWith('DELETE'),
    );
    expect(deletes).toHaveLength(0);
  });

  it('ensureActiveWatch keeps the historic throw for a genuine concurrent delete', async () => {
    // Zero rows + absent row + NO marker: something deleted the row
    // between our insert attempt and the read (the skip path above is
    // excluded by the marker read) — fail the login loudly rather than
    // strand a watchless session silently, exactly as before.
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 0 });
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { ensureActiveWatch } = require('./db');

    await expect(ensureActiveWatch(STEAM, 'pt')).rejects.toThrow(
      /lost a concurrent race/,
    );
  });

  it('ensureActiveWatch degrades to full-consent when the marker column is pending (021)', async () => {
    // Pre-migration DB: the conditional INSERT fails with a
    // column-missing error — fall back to the unconditional insert (old
    // semantics), loudly (warn-once, same discipline as the 020 bridge).
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockExecute.mockRejectedValueOnce(
      new Error('table accounts has no column named: history_only'),
    );
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 1 });

    const {
      ensureActiveWatch,
      resetHistoryOnlyColumnWarnForTests,
    } = require('./db');
    resetHistoryOnlyColumnWarnForTests();
    const { profile, activated } = await ensureActiveWatch(STEAM, 'pt');

    expect(activated).toBe(true);
    expect(profile).toMatchObject({ steamId: STEAM, status: 'active' });
    const inserts = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watched_profiles'),
    );
    expect(inserts).toHaveLength(2);
    expect(String(inserts[0][0]?.sql ?? inserts[0][0])).toContain(
      'WHERE NOT EXISTS',
    );
    expect(String(inserts[1][0]?.sql ?? inserts[1][0])).not.toContain(
      'history_only',
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('history_only is missing'),
    );
    warn.mockRestore();
  });

  it('ensureActiveWatch is idempotent on active rows (activated=false, locale refreshed)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 0 });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          status: 'active',
          locale: 'pt',
          requested_at: '2026-09-01T00:00:00.000Z',
          activated_at: '2026-09-01T00:00:00.000Z',
          last_notified_at: null,
        },
      ],
    });
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 1 });

    const { ensureActiveWatch } = require('./db');
    const { profile, activated } = await ensureActiveWatch(STEAM, 'en');

    expect(activated).toBe(false);
    expect(profile.status).toBe('active');
    expect(profile.locale).toBe('en');
    const update = mockExecute.mock.calls.find(
      (call) =>
        String(call[0]?.sql ?? call[0]).includes('SET locale = COALESCE') &&
        String(call[0]?.sql ?? call[0]).includes("status = 'active'"),
    );
    expect(String(update[0]?.sql ?? update[0])).toContain(
      'COALESCE(?, locale)',
    );
  });

  it('ensureActiveWatch flips account-less legacy pending rows to active (grandfathered consent)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 0 });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          status: 'pending',
          locale: 'es',
          requested_at: '2026-09-01T00:00:00.000Z',
          activated_at: null,
          last_notified_at: null,
        },
      ],
    });
    // No accounts row (pre-confirmation rows never created one).
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 1 });

    const { ensureActiveWatch } = require('./db');
    const { profile, activated } = await ensureActiveWatch(STEAM, 'pt');

    expect(activated).toBe(true);
    expect(profile.status).toBe('active');
    expect(profile.locale).toBe('pt');
    const flip = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes("SET status = 'active'"),
    );
    expect(String(flip[0]?.sql ?? flip[0])).toContain(
      "AND status = 'pending'",
    );
  });

  it('ensureActiveWatch flips pending rows with a CONFIRMED account', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 0 });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          status: 'pending',
          locale: 'es',
          requested_at: '2026-09-01T00:00:00.000Z',
          activated_at: null,
          last_notified_at: null,
        },
      ],
    });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          created_at: '2026-09-01T00:00:00.000Z',
          confirmed_at: '2026-09-02T00:00:00.000Z',
          confirm_token_hash: null,
          confirm_expires_at: null,
          locale: 'es',
          last_login_at: null,
        },
      ],
    });
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 1 });

    const { ensureActiveWatch } = require('./db');
    const { profile, activated } = await ensureActiveWatch(STEAM, 'pt');

    expect(activated).toBe(true);
    expect(profile.status).toBe('active');
  });

  it('ensureActiveWatch LEAVES pending rows with an UNCONFIRMED account (link click owns them)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 0 });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          status: 'pending',
          locale: 'es',
          requested_at: '2026-09-01T00:00:00.000Z',
          activated_at: null,
          last_notified_at: null,
        },
      ],
    });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          created_at: '2026-09-01T00:00:00.000Z',
          confirmed_at: null,
          confirm_token_hash: 'ab'.repeat(32),
          confirm_expires_at: '2026-09-03T00:00:00.000Z',
          locale: 'es',
          last_login_at: null,
        },
      ],
    });

    const { ensureActiveWatch } = require('./db');
    const { profile, activated } = await ensureActiveWatch(STEAM, 'pt');

    // No flip, no welcome owed — the outstanding link click activates.
    expect(activated).toBe(false);
    expect(profile.status).toBe('pending');
    const flips = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes("SET status = 'active'"),
    );
    expect(flips).toHaveLength(0);
  });

  it('ensureActiveWatch handles a lost flip race by rereading (activated=false)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 0 });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          status: 'pending',
          locale: 'pt',
          requested_at: '2026-09-01T00:00:00.000Z',
          activated_at: null,
          last_notified_at: null,
        },
      ],
    });
    // No accounts row: the flip branch is reached, then loses the race.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 0 });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          status: 'active',
          locale: 'pt',
          requested_at: '2026-09-01T00:00:00.000Z',
          activated_at: '2026-09-02T00:00:00.000Z',
          last_notified_at: null,
        },
      ],
    });

    const { ensureActiveWatch } = require('./db');
    const { profile, activated } = await ensureActiveWatch(STEAM, 'pt');

    expect(activated).toBe(false);
    expect(profile.status).toBe('active');
    expect(profile.activatedAt).toBe('2026-09-02T00:00:00.000Z');
  });

  it('ensureActiveWatch validates before touching the client', async () => {
    const { ensureActiveWatch } = require('./db');
    await expect(ensureActiveWatch('short')).rejects.toThrow(/17 digits/);
    expect(mockExecute).not.toHaveBeenCalled();
  });

  it('getAccount returns the row or null', async () => {
    const { getAccount } = require('./db');

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(getAccount(STEAM)).resolves.toBeNull();

    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          created_at: '2026-09-08T00:00:00.000Z',
          confirmed_at: null,
          confirm_token_hash: 'ab'.repeat(32),
          confirm_expires_at: '2026-09-09T00:00:00.000Z',
          locale: null,
        },
      ],
    });
    await expect(getAccount(STEAM)).resolves.toMatchObject({
      steamId: STEAM,
      confirmedAt: null,
    });
    await expect(getAccount('short')).rejects.toThrow(/17 digits/);
  });

  it('issueConfirmToken arms the token only for existing rows', async () => {
    const { issueConfirmToken } = require('./db');
    const hash = 'ab'.repeat(32);

    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });
    await expect(
      issueConfirmToken(STEAM, hash, '2026-09-09T00:00:00.000Z'),
    ).resolves.toBe(true);

    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });
    await expect(
      issueConfirmToken(STEAM, hash, '2026-09-09T00:00:00.000Z'),
    ).resolves.toBe(false);
  });

  it('issueConfirmToken never touches confirmed accounts and validates the hash', async () => {
    const { issueConfirmToken } = require('./db');

    await expect(
      issueConfirmToken(STEAM, 'not-a-hash', '2026-09-09T00:00:00.000Z'),
    ).rejects.toThrow(/64 lowercase hex/);

    const hash = 'ab'.repeat(32);
    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });
    await expect(
      issueConfirmToken(STEAM, hash, '2026-09-09T00:00:00.000Z'),
    ).resolves.toBe(true);
    const update = mockExecute.mock.calls.at(-1);
    expect(String(update[0]?.sql ?? update[0])).toContain(
      'confirmed_at IS NULL',
    );
  });

  it('clearConfirmToken rolls back by compare-and-delete (hash match + unconfirmed only)', async () => {
    const { clearConfirmToken } = require('./db');
    const hash = 'ab'.repeat(32);

    await expect(clearConfirmToken(STEAM, 'not-a-hash')).rejects.toThrow(
      /64 lowercase hex/,
    );
    await expect(clearConfirmToken('short', hash)).rejects.toThrow(
      /17 digits/,
    );

    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });
    await expect(clearConfirmToken(STEAM, hash)).resolves.toBe(true);
    const update = mockExecute.mock.calls.at(-1);
    const sql = String(update[0]?.sql ?? update[0]);
    // Compare-and-delete: the exact hash must appear in the predicate so a
    // concurrent click (consumed) or resend generation (replaced) is never
    // clobbered by a late rollback — and a confirmed account never loses
    // its confirmation trace.
    expect(sql).toContain('confirm_token_hash = ?');
    expect(sql).toContain('confirmed_at IS NULL');
    expect(sql).toContain('confirm_token_hash = NULL');
    expect(sql).toContain('confirm_expires_at = NULL');
    expect((update[0] as { args: unknown[] }).args).toEqual([STEAM, hash]);

    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });
    await expect(clearConfirmToken(STEAM, hash)).resolves.toBe(false);
  });

  it('issueConfirmTokenIfAbsent arms only when no generation is outstanding (atomic guard)', async () => {
    const { issueConfirmTokenIfAbsent } = require('./db');
    const hash = 'ab'.repeat(32);

    await expect(
      issueConfirmTokenIfAbsent(STEAM, 'not-a-hash', '2026-09-09T00:00:00.000Z'),
    ).rejects.toThrow(/64 lowercase hex/);
    await expect(
      issueConfirmTokenIfAbsent('short', hash, '2026-09-09T00:00:00.000Z'),
    ).rejects.toThrow(/17 digits/);

    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });
    await expect(
      issueConfirmTokenIfAbsent(STEAM, hash, '2026-09-09T00:00:00.000Z'),
    ).resolves.toBe(true);
    const update = mockExecute.mock.calls.at(-1);
    const sql = String(update[0]?.sql ?? update[0]);
    // Same arming as the unconditional issue, plus the absent-guard: one
    // statement, no read-then-write window for the reconcile/resend race.
    expect(sql).toContain('confirmed_at IS NULL');
    expect(sql).toContain('confirm_token_hash IS NULL');
    expect((update[0] as { args: unknown[] }).args).toEqual([
      hash,
      '2026-09-09T00:00:00.000Z',
      STEAM,
    ]);

    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });
    await expect(
      issueConfirmTokenIfAbsent(STEAM, hash, '2026-09-09T00:00:00.000Z'),
    ).resolves.toBe(false);
  });

  it('consumeConfirmToken resolves the winner row or null in one statement', async () => {
    const { consumeConfirmToken } = require('./db');
    const hash = 'ab'.repeat(32);

    mockExecute.mockResolvedValueOnce({ rows: [{ steam_id: STEAM }] });
    await expect(consumeConfirmToken(hash)).resolves.toBe(STEAM);
    const update = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE accounts'),
    );
    // Atomic consume: expiry + single-use + unconfirmed all in the
    // predicate — no read-then-write race for double-clicks.
    const sql = String(update[0]?.sql ?? update[0]);
    expect(sql).toContain('confirm_token_hash = ?');
    expect(sql).toContain('confirmed_at IS NULL');
    expect(sql).toContain('confirm_expires_at > ?');
    expect(sql).toContain('RETURNING steam_id');
    // The click is explicit full consent: a reconnect marker never
    // outlives it (swap promise — a confirmed-then-swapped account must
    // re-arm notifications on return, not hit the fresh skip).
    expect(sql).toContain('history_only = 0');

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(consumeConfirmToken(hash)).resolves.toBeNull();

    await expect(consumeConfirmToken('not-hex')).rejects.toThrow(
      /confirm token hash/,
    );
  });

  it('consumeConfirmToken confirms without the marker when 021 is pending (fallback)', async () => {
    const { consumeConfirmToken } = require('./db');
    const hash = 'ab'.repeat(32);

    mockExecute.mockRejectedValueOnce(
      new Error('table accounts has no column named: history_only'),
    );
    mockExecute.mockResolvedValueOnce({ rows: [{ steam_id: STEAM }] });
    await expect(consumeConfirmToken(hash)).resolves.toBe(STEAM);

    const updates = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE accounts'),
    );
    expect(updates).toHaveLength(2);
    expect(String(updates[1][0]?.sql ?? updates[1][0])).not.toContain(
      'history_only',
    );
  });

  it('activateWatch flips pending->active with activated_at', async () => {
    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });

    const { activateWatch } = require('./db');
    await expect(activateWatch(STEAM)).resolves.toBe(true);

    const update = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE watched_profiles'),
    );
    expect(String(update[0]?.sql ?? update[0])).toContain("status = 'active'");
    expect(String(update[0]?.sql ?? update[0])).toContain("status = 'pending'");
  });

  it('activateWatch returns false when already active (only the flipper owns side effects)', async () => {
    // Strict rowsAffected semantics: two unsynchronized activators (the
    // confirm POST and the bot reconcile) must never BOTH believe they
    // flipped the row, or the user gets two welcomes. Exactly one UPDATE
    // wins; everyone else reads false and stands down — no fallback
    // re-read (re-reading to "confirm" would resurrect the race).
    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });

    const { activateWatch } = require('./db');
    await expect(activateWatch(STEAM)).resolves.toBe(false);
    // PRAGMA + UPDATE only: no follow-up SELECT (the UPDATE's own
    // EXISTS subqueries don't count — only top-level statements do).
    expect(mockExecute).toHaveBeenCalledTimes(2);
    const selects = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0])
        .trimStart()
        .startsWith('SELECT'),
    );
    expect(selects).toHaveLength(0);
  });

  it('activateWatch returns false when nothing was ever requested', async () => {
    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { activateWatch } = require('./db');
    await expect(activateWatch(STEAM)).resolves.toBe(false);
  });

  it('activateWatch gates on confirmation (click-to-activate)', async () => {
    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });

    const { activateWatch } = require('./db');
    await expect(activateWatch(STEAM)).resolves.toBe(true);

    const update = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE watched_profiles'),
    );
    const sql = String(update[0]?.sql ?? update[0]);
    expect(sql).toContain('confirmed_at IS NOT NULL');
    expect(sql).toContain('NOT EXISTS');
    expect(update[0].args).toEqual([
      expect.any(String),
      STEAM,
      STEAM,
      STEAM,
    ]);
  });

  it('activateWatch refuses unconfirmed pending watches', async () => {
    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });
    mockExecute.mockResolvedValueOnce({ rows: [{ status: 'pending' }] });

    const { activateWatch } = require('./db');
    await expect(activateWatch(STEAM)).resolves.toBe(false);
  });

  it('listExpiredUnnoticedConfirms maps candidates and guards the limit', async () => {
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          watch_locale: 'pt',
          account_locale: null,
          expires_at: '2026-09-01T00:00:00.000Z',
        },
      ],
    });

    const { listExpiredUnnoticedConfirms } = require('./db');
    await expect(listExpiredUnnoticedConfirms()).resolves.toEqual([
      {
        steamId: STEAM,
        watchLocale: 'pt',
        accountLocale: null,
        expiresAt: '2026-09-01T00:00:00.000Z',
      },
    ]);

    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('FROM accounts'),
    );
    const sql = String(select[0]?.sql ?? select[0]);
    expect(sql).toContain('confirmed_at IS NULL');
    expect(sql).toContain('confirm_expire_noticed_for');
    expect(sql).toContain("w.status = 'pending'");
    expect(sql).toContain('LIMIT ?');
    expect(select[0].args[1]).toBe(10);

    await expect(listExpiredUnnoticedConfirms(NaN)).rejects.toThrow(/finite/);
  });

  it('getAccountByConfirmTokenHash reads without spending the token', async () => {
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: STEAM,
          created_at: '2026-09-01T00:00:00.000Z',
          confirmed_at: null,
          confirm_token_hash: 'ab'.repeat(32),
          confirm_expires_at: '2030-01-01T00:00:00.000Z',
          locale: 'pt',
        },
      ],
    });

    const { getAccountByConfirmTokenHash } = require('./db');
    await expect(
      getAccountByConfirmTokenHash('ab'.repeat(32)),
    ).resolves.toMatchObject({ steamId: STEAM, confirmedAt: null });

    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes(
        'FROM accounts WHERE confirm_token_hash = ?',
      ),
    );
    expect(select).toBeDefined();

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(
      getAccountByConfirmTokenHash('ab'.repeat(32)),
    ).resolves.toBeNull();

    await expect(getAccountByConfirmTokenHash('not-hex')).rejects.toThrow(
      /confirm token hash/,
    );
  });

  it('markExpireNoticed writes conditionally (concurrent click wins)', async () => {
    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });

    const { markExpireNoticed } = require('./db');
    await expect(
      markExpireNoticed(STEAM, '2026-09-01T00:00:00.000Z'),
    ).resolves.toBe(true);

    const update = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE accounts'),
    );
    const sql = String(update[0]?.sql ?? update[0]);
    expect(sql).toContain('confirm_expire_noticed_for = ?');
    expect(sql).toContain('confirmed_at IS NULL');
    expect(sql).toContain('confirm_expires_at = ?');

    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });
    await expect(
      markExpireNoticed(STEAM, '2026-09-01T00:00:00.000Z'),
    ).resolves.toBe(false);

    await expect(
      markExpireNoticed('short', '2026-09-01T00:00:00.000Z'),
    ).rejects.toThrow(/17 digits/);
    await expect(markExpireNoticed(STEAM, '')).rejects.toThrow(/expiresAt/);
  });

  it('deactivateWatch deletes the row (opt-out PII removal)', async () => {
    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });

    const { deactivateWatch } = require('./db');
    await expect(deactivateWatch(STEAM)).resolves.toBe(true);

    const del = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('DELETE FROM watched_profiles'),
    );
    expect(del).toBeDefined();
  });

  it('deactivateWatch returns false when nothing was stored', async () => {
    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });

    const { deactivateWatch } = require('./db');
    await expect(deactivateWatch(STEAM)).resolves.toBe(false);
  });

  it('deleteAccount removes the signup row (opt-out half, always paired)', async () => {
    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });

    const { deleteAccount } = require('./db');
    await expect(deleteAccount(STEAM)).resolves.toBe(true);

    const del = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('DELETE FROM accounts'),
    );
    expect(del).toBeDefined();

    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });
    await expect(deleteAccount(STEAM)).resolves.toBe(false);
    await expect(deleteAccount('short')).rejects.toThrow(/17 digits/);
  });

  it('removeWatchAndAccount deletes both rows in one batch (atomic opt-out)', async () => {
    const { removeWatchAndAccount } = require('./db');

    mockBatch.mockResolvedValueOnce([
      { rowsAffected: 1 },
      { rowsAffected: 1 },
    ]);
    await expect(removeWatchAndAccount(STEAM)).resolves.toEqual({
      accountDeleted: true,
      watchDeleted: true,
    });

    // One batch, account statement first: a single transaction, both rows
    // go or neither does. History links are DELIBERATELY untouched here
    // (product decision): unfriending hides history via the footprint
    // gate, but the links persist and resurface on re-add — only the
    // explicit Clear and the TTL purge cut them.
    expect(mockBatch).toHaveBeenCalledTimes(1);
    const statements = mockBatch.mock.calls[0][0];
    expect(statements).toHaveLength(2);
    expect(String(statements[0].sql)).toContain('DELETE FROM accounts');
    expect(String(statements[1].sql)).toContain('DELETE FROM watched_profiles');
    expect(
      statements.some((statement: { sql: string }) =>
        statement.sql.includes('searcher_steam_id'),
      ),
    ).toBe(false);

    mockBatch.mockResolvedValueOnce([
      { rowsAffected: 1 },
      { rowsAffected: 0 },
    ]);
    // Asymmetric shape (the reconnect → unfriend cycle): an account row
    // WITHOUT a watch still gets its account deleted — both DELETEs run
    // unconditionally, so neither row's removal depends on the other's
    // existence. This is what keeps the account-only state clearable on
    // the live friend-remove path.
    await expect(removeWatchAndAccount(STEAM)).resolves.toEqual({
      accountDeleted: true,
      watchDeleted: false,
    });

    mockBatch.mockResolvedValueOnce([
      { rowsAffected: 0 },
      { rowsAffected: 0 },
    ]);
    await expect(removeWatchAndAccount(STEAM)).resolves.toEqual({
      accountDeleted: false,
      watchDeleted: false,
    });
    await expect(removeWatchAndAccount('short')).rejects.toThrow(/17 digits/);
  });

  it('removeWatchAndAccount needs no 020 handling (no column referenced)', async () => {
    // Neither DELETE touches searcher_steam_id, so a pending migration
    // can never break opt-out — the bridge lives in recordSearch only.
    // Pinned with the REAL schema-missing message (not a generic throw)
    // so a future re-added column statement cannot slip in a "helpful"
    // catch-and-retry here unnoticed.
    mockBatch.mockRejectedValueOnce(
      new Error(
        'table searches has no column named: searcher_steam_id',
      ),
    );
    const { removeWatchAndAccount } = require('./db');

    await expect(removeWatchAndAccount(STEAM)).rejects.toThrow(
      /searcher_steam_id/,
    );
    // Rethrown as-is, single attempt: no fallback batch, no warn.
    expect(mockBatch).toHaveBeenCalledTimes(1);
  });

  it('listOrphanAccounts returns steam_ids with no watch row (LEFT JOIN)', async () => {
    const { listOrphanAccounts } = require('./db');

    mockExecute.mockResolvedValueOnce({
      rows: [{ steam_id: STEAM }, { steam_id: '76561198000000002' }],
    });
    await expect(listOrphanAccounts()).resolves.toEqual([
      STEAM,
      '76561198000000002',
    ]);

    expect(mockExecute).toHaveBeenCalledTimes(2);
    const select = mockExecute.mock.calls[1][0];
    expect(String(select.sql)).toContain('LEFT JOIN watched_profiles');
    expect(String(select.sql)).toContain('w.steam_id IS NULL');
  });

  it('listOrphanAccounts returns empty when every account has a watch', async () => {
    const { listOrphanAccounts } = require('./db');

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(listOrphanAccounts()).resolves.toEqual([]);
  });

  it('deleteSearcherHistory de-attributes (never deletes) and validates the id', async () => {
    const { deleteSearcherHistory } = require('./db');

    mockExecute.mockResolvedValueOnce({ rowsAffected: 4 });
    await expect(deleteSearcherHistory(STEAM)).resolves.toBe(4);

    const update = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE searches'),
    );
    expect(String(update[0]?.sql ?? update[0])).toContain(
      'SET searcher_steam_id = NULL',
    );
    expect(update[0].args).toEqual([STEAM]);

    await expect(deleteSearcherHistory('short')).rejects.toThrow(/17 digits/);
    expect(mockCreateClient).toHaveBeenCalledTimes(1);
  });

  it('purgeExpiredSearcherLinks de-attributes only rows older than the cutoff', async () => {
    const { purgeExpiredSearcherLinks } = require('./db');

    mockExecute.mockResolvedValueOnce({ rowsAffected: 11 });
    await expect(
      purgeExpiredSearcherLinks('2025-10-06T00:00:00.000Z'),
    ).resolves.toBe(11);

    const update = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE searches'),
    );
    expect(String(update[0]?.sql ?? update[0])).toContain(
      'SET searcher_steam_id = NULL',
    );
    // Plain range UPDATE on the composite partial index (no subquery):
    // the column lives on searches, where searched_at already is.
    expect(String(update[0]?.sql ?? update[0])).toContain(
      'searched_at < ?',
    );
    expect(update[0].args).toEqual(['2025-10-06T00:00:00.000Z']);
  });

  it('purgeExpiredSearcherLinks throws on garbage cutoffs (never a silent full wipe)', async () => {
    const { purgeExpiredSearcherLinks } = require('./db');

    await expect(purgeExpiredSearcherLinks('')).rejects.toThrow(
      /retention cutoff/,
    );
    await expect(purgeExpiredSearcherLinks('next Tuesday')).rejects.toThrow(
      /retention cutoff/,
    );
    await expect(purgeExpiredSearcherLinks(null)).rejects.toThrow(
      /retention cutoff/,
    );
    expect(mockExecute).not.toHaveBeenCalled();
  });

  it('getWatchStatus maps pending/active/null and collapses garbage to pending', async () => {
    const { getWatchStatus } = require('./db');

    mockExecute.mockResolvedValueOnce({ rows: [{ status: 'pending' }] });
    await expect(getWatchStatus(STEAM)).resolves.toBe('pending');

    mockExecute.mockResolvedValueOnce({ rows: [{ status: 'active' }] });
    await expect(getWatchStatus(STEAM)).resolves.toBe('active');

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(getWatchStatus(STEAM)).resolves.toBeNull();

    // Same contract as toWatchedProfile: the row exists but is not active.
    mockExecute.mockResolvedValueOnce({ rows: [{ status: 'banned' }] });
    await expect(getWatchStatus(STEAM)).resolves.toBe('pending');
  });

  it('getWatchStatus throws on invalid steamId', async () => {
    const { getWatchStatus } = require('./db');

    await expect(getWatchStatus('nope')).rejects.toThrow(/17 digits/);
  });

  it('enqueueEvent inserts a notify with the search id (not a duplicate)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] }); // pre-check: unseen
    mockExecute.mockResolvedValueOnce({ rows: [], lastInsertRowid: 7 });

    const { enqueueEvent } = require('./db');
    const result = await enqueueEvent(STEAM, 'notify', 'search-1');

    expect(result).toEqual({ eventId: 7, duplicate: false });
    const insert = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watch_events'),
    );
    expect(insert[0].args).toEqual([
      'search-1',
      STEAM,
      'notify',
      expect.any(String),
    ]);
  });

  it('enqueueEvent returns duplicate without inserting when the search was already queued', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ id: 5 }] });

    const { enqueueEvent } = require('./db');
    const result = await enqueueEvent(STEAM, 'notify', 'search-1');

    expect(result).toEqual({ eventId: 5, duplicate: true });
    const inserts = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watch_events'),
    );
    expect(inserts).toHaveLength(0);
  });

  it('enqueueEvent inserts invites with NULL search_id and no pre-check', async () => {
    // PRAGMA (placeholder) + open-invite SELECT (empty) + INSERT.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [], lastInsertRowid: 3 });

    const { enqueueEvent } = require('./db');
    const result = await enqueueEvent(STEAM, 'invite');

    expect(result).toEqual({ eventId: 3, duplicate: false });
    expect(mockExecute).toHaveBeenCalledTimes(3);
    expect(mockExecute.mock.calls[2][0].args[0]).toBeNull();
  });

  it('enqueueEvent accepts the welcome and confirm_resend lanes without a search', async () => {
    // PRAGMA + INSERT each (no search pre-check, no invite open-dedupe —
    // one row per request, throttling enforced by the fulfilling poller).
    mockExecute.mockResolvedValueOnce({ rows: [], lastInsertRowid: 11 });
    mockExecute.mockResolvedValueOnce({ rows: [], lastInsertRowid: 12 });

    const { enqueueEvent } = require('./db');
    await expect(enqueueEvent(STEAM, 'welcome')).resolves.toEqual({
      eventId: 11,
      duplicate: false,
    });
    await expect(enqueueEvent(STEAM, 'confirm_resend')).resolves.toEqual({
      eventId: 12,
      duplicate: false,
    });

    const inserts = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watch_events'),
    );
    expect(inserts).toHaveLength(2);
    expect(inserts[0][0].args[2]).toBe('welcome');
    expect(inserts[1][0].args[2]).toBe('confirm_resend');
  });

  it('enqueueEvent collapses a second invite while one is still open', async () => {
    // PRAGMA + open-invite SELECT finds the still-queued first invite.
    mockExecute.mockResolvedValueOnce({ rows: [{ id: 8 }] });

    const { enqueueEvent } = require('./db');
    const result = await enqueueEvent(STEAM, 'invite');

    expect(result).toEqual({ eventId: 8, duplicate: true });
    const inserts = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watch_events'),
    );
    expect(inserts).toHaveLength(0);
  });

  it('enqueueEvent allows a new invite after the previous one settled', async () => {
    // PRAGMA + open-invite SELECT (sent/dropped do not block) + INSERT.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [], lastInsertRowid: 9 });

    const { enqueueEvent } = require('./db');
    const result = await enqueueEvent(STEAM, 'invite');

    expect(result).toEqual({ eventId: 9, duplicate: false });
    const openCheck = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('FROM watch_events'),
    );
    // Only open (queued/claimed) invites block — settled history does not.
    expect(String(openCheck[0]?.sql ?? openCheck[0])).toContain(
      "status IN ('queued', 'claimed')",
    );
  });

  it('enqueueEvent throws on invalid kind/steamId/searchId', async () => {
    const { enqueueEvent } = require('./db');

    await expect(enqueueEvent(STEAM, 'email' as never)).rejects.toThrow(
      /event kind/,
    );
    await expect(enqueueEvent('short', 'notify')).rejects.toThrow(/17 digits/);
    await expect(enqueueEvent(STEAM, 'notify', '')).rejects.toThrow(/searchId/);
    // All validation runs before any client is built (fail-fast, no wasted
    // connections — matters on serverless).
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('enqueueEvent treats a concurrent UNIQUE collision as duplicate (re-reads the winner)', async () => {
    // PRAGMA, pre-check SELECT (miss), INSERT (loses the race)...
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockRejectedValueOnce(
      new Error('UNIQUE constraint failed: watch_events.search_id'),
    );
    // ...re-read finds the winner's row.
    mockExecute.mockResolvedValueOnce({ rows: [{ id: 11 }] });

    const { enqueueEvent } = require('./db');
    const result = await enqueueEvent(STEAM, 'notify', 'search-race');

    expect(result).toEqual({ eventId: 11, duplicate: true });
  });

  it('enqueueEvent collapses a concurrent invite race via the open-invite index', async () => {
    // PRAGMA, pre-check SELECT (miss — rival not yet visible), INSERT
    // (loses the race on idx_watch_events_open_invite)...
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockRejectedValueOnce(
      new Error('UNIQUE constraint failed: watch_events.steam_id'),
    );
    // ...re-read finds the winner's open row.
    mockExecute.mockResolvedValueOnce({ rows: [{ id: 12 }] });

    const { enqueueEvent } = require('./db');
    const result = await enqueueEvent(STEAM, 'invite');

    expect(result).toEqual({ eventId: 12, duplicate: true });
    const inserts = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO watch_events'),
    );
    expect(inserts).toHaveLength(1);
  });

  it('enqueueEvent rethrows non-unique invite INSERT failures untouched', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockRejectedValueOnce(new Error('db down'));

    const { enqueueEvent } = require('./db');
    await expect(enqueueEvent(STEAM, 'invite')).rejects.toThrow('db down');
  });

  it('countInvitesSentSince counts sent invites at/after the boundary', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ n: 7 }] });

    const { countInvitesSentSince } = require('./db');
    await expect(
      countInvitesSentSince('2026-01-01T00:00:00.000Z'),
    ).resolves.toBe(7);
    const call = mockExecute.mock.calls.find((c) =>
      String(c[0]?.sql ?? c[0]).includes('COUNT(*)'),
    );
    expect(String(call[0]?.sql ?? call[0])).toContain('sent_at IS NOT NULL');
    expect(String(call[0]?.sql ?? call[0])).toContain("status = 'sent'");
    expect(call[0]?.args).toEqual(['2026-01-01T00:00:00.000Z']);
  });

  it('countInvitesSentSince throws on a non-ISO boundary', async () => {
    const { countInvitesSentSince } = require('./db');
    await expect(countInvitesSentSince('yesterday')).rejects.toThrow(
      /ISO-8601/,
    );
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('enqueueEvent rethrows non-unique INSERT failures untouched', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockRejectedValueOnce(new Error('db down'));

    const { enqueueEvent } = require('./db');
    await expect(enqueueEvent(STEAM, 'notify', 'search-race')).rejects.toThrow(
      'db down',
    );
  });

  it('claimNextQueuedEvents claims atomically via a single UPDATE...RETURNING', async () => {
    const rows = [
      {
        id: 1,
        search_id: 'search-1',
        steam_id: STEAM,
        kind: 'notify',
        status: 'claimed',
        created_at: '2026-09-08T00:00:00.000Z',
        claimed_at: '2026-09-08T00:00:01.000Z',
        sent_at: null,
      },
    ];
    mockExecute.mockResolvedValueOnce({ rows });

    const { claimNextQueuedEvents } = require('./db');
    const claimed = await claimNextQueuedEvents('notify', 5);

    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toEqual({
      id: 1,
      searchId: 'search-1',
      steamId: STEAM,
      kind: 'notify',
      status: 'claimed',
      createdAt: '2026-09-08T00:00:00.000Z',
      claimedAt: '2026-09-08T00:00:01.000Z',
      sentAt: null,
    });
    // Exactly one statement (PRAGMA aside): no read-then-write race window.
    const updates = mockExecute.mock.calls.filter((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE watch_events'),
    );
    expect(updates).toHaveLength(1);
    expect(String(updates[0][0]?.sql ?? updates[0][0])).toContain('RETURNING');
    expect(updates[0][0].args).toEqual([expect.any(String), 'notify', 5]);
  });
  it('claimNextQueuedEvents clamps the limit, no-ops on zero, throws on NaN', async () => {
    const { claimNextQueuedEvents } = require('./db');

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(claimNextQueuedEvents('invite', 500)).resolves.toEqual([]);
    const update = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE watch_events'),
    );
    expect(update[0].args[2]).toBe(100);

    // Zero capacity: returns [] without issuing the claim statement —
    // getClient is memoized from the call above, so zero executes at all.
    mockExecute.mockClear();
    await expect(claimNextQueuedEvents('invite', 0)).resolves.toEqual([]);
    expect(mockExecute).not.toHaveBeenCalled();

    await expect(claimNextQueuedEvents('invite', NaN)).rejects.toThrow(
      /finite/,
    );
    await expect(claimNextQueuedEvents('invite', -3)).resolves.toEqual([]);
  });

  it('claimNextQueuedEvents sorts by id (RETURNING order is not guaranteed)', async () => {
    const row = (id: number) => ({
      id,
      search_id: null,
      steam_id: STEAM,
      kind: 'invite',
      status: 'claimed',
      created_at: '2026-09-08T00:00:00.000Z',
      claimed_at: '2026-09-08T00:00:01.000Z',
      sent_at: null,
    });
    mockExecute.mockResolvedValueOnce({ rows: [row(9), row(3)] });

    const { claimNextQueuedEvents } = require('./db');
    const claimed = await claimNextQueuedEvents('invite', 10);

    expect(claimed.map((e: { id: number }) => e.id)).toEqual([3, 9]);
  });

  it('claimNextQueuedEvents preserves the welcome/confirm_resend lanes', async () => {
    const row = (id: number, kind: string) => ({
      id,
      search_id: null,
      steam_id: STEAM,
      kind,
      status: 'claimed',
      created_at: '2026-09-08T00:00:00.000Z',
      claimed_at: '2026-09-08T00:00:01.000Z',
      sent_at: null,
    });
    mockExecute.mockResolvedValueOnce({
      rows: [row(1, 'welcome'), row(2, 'confirm_resend'), row(3, 'bogus')],
    });

    const { claimNextQueuedEvents } = require('./db');
    const claimed = await claimNextQueuedEvents('welcome', 5);

    expect(claimed.map((e: { kind: string }) => e.kind)).toEqual([
      'welcome',
      'confirm_resend',
      'invite',
    ]);
  });

  it('markEventSent flips a claimed row and bumps the cooldown clock atomically', async () => {
    mockBatch.mockResolvedValueOnce([{ rowsAffected: 1 }, { rowsAffected: 1 }]);

    const { markEventSent } = require('./db');
    await expect(markEventSent(9)).resolves.toBe(true);

    expect(mockBatch).toHaveBeenCalledTimes(1);
    const statements = mockBatch.mock.calls[0][0];
    expect(statements).toHaveLength(2);
    expect(statements[0].sql).toContain("status = 'sent'");
    expect(statements[0].sql).toContain("status = 'claimed'");
    expect(statements[1].sql).toContain('last_notified_at');
    expect(statements[1].sql).toContain("kind = 'notify'");
    // The cooldown bump is guarded by the sent_at this call just wrote —
    // a duplicate markEventSent (first statement: 0 rows) turns the second
    // into a no-op instead of pushing the cooldown forward again.
    expect(statements[1].sql).toContain('sent_at = ?');
    expect(statements[1].args).toHaveLength(3);
  });

  it('markEventSent returns false when the row was never claimed', async () => {
    mockBatch.mockResolvedValueOnce([{ rowsAffected: 0 }, { rowsAffected: 0 }]);

    const { markEventSent } = require('./db');
    await expect(markEventSent(9)).resolves.toBe(false);
  });

  it('markEventDropped settles claimed rows only', async () => {
    const { markEventDropped } = require('./db');

    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });
    await expect(markEventDropped(9)).resolves.toBe(true);

    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });
    await expect(markEventDropped(9)).resolves.toBe(false);
  });

  it('resetStaleClaims requeues old claims and validates the window', async () => {
    const { resetStaleClaims } = require('./db');

    mockExecute.mockResolvedValueOnce({ rowsAffected: 3 });
    await expect(resetStaleClaims(30)).resolves.toBe(3);

    const update = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE watch_events'),
    );
    expect(String(update[0]?.sql ?? update[0])).toContain("status = 'queued'");

    await expect(resetStaleClaims(0)).rejects.toThrow(/positive minutes/);
    await expect(resetStaleClaims(NaN)).rejects.toThrow(/positive minutes/);
  });

  it('isWithinCooldown reads the notify clock (open on missing/corrupt)', async () => {
    const { isWithinCooldown } = require('./db');

    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          last_notified_at: new Date(Date.now() - 3600000).toISOString(),
        },
      ],
    });
    await expect(isWithinCooldown(STEAM, 24)).resolves.toBe(true);

    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          last_notified_at: new Date(Date.now() - 25 * 3600000).toISOString(),
        },
      ],
    });
    await expect(isWithinCooldown(STEAM, 24)).resolves.toBe(false);

    mockExecute.mockResolvedValueOnce({ rows: [{ last_notified_at: null }] });
    await expect(isWithinCooldown(STEAM, 24)).resolves.toBe(false);

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(isWithinCooldown(STEAM, 24)).resolves.toBe(false);

    await expect(isWithinCooldown(STEAM, 0)).rejects.toThrow(/positive hours/);
    await expect(isWithinCooldown('short', 24)).rejects.toThrow(/17 digits/);
  });

  it('listWatchedProfiles returns all rows oldest-first without filter', async () => {
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          steam_id: '76561198000000002',
          status: 'active',
          locale: 'en',
          requested_at: '2026-09-08T01:00:00.000Z',
          activated_at: '2026-09-08T02:00:00.000Z',
          last_notified_at: null,
        },
      ],
    });

    const { listWatchedProfiles } = require('./db');
    const rows = await listWatchedProfiles();

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      steamId: '76561198000000002',
      status: 'active',
      locale: 'en',
    });
    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('FROM watched_profiles'),
    );
    expect(String(select[0]?.sql ?? select[0])).not.toContain('WHERE');
  });

  it('listWatchedProfiles filters by status and rejects anything else', async () => {
    const { listWatchedProfiles } = require('./db');

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(listWatchedProfiles('pending')).resolves.toEqual([]);
    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('FROM watched_profiles'),
    );
    expect(String(select[0]?.sql ?? select[0])).toContain('WHERE status = ?');
    expect(select[0].args).toEqual(['pending']);

    await expect(listWatchedProfiles('banned' as never)).rejects.toThrow(
      /status filter/,
    );
  });

  it('hints db:migrate when listWatchedProfiles hits a missing schema', async () => {
    // PRAGMA placeholder comes from beforeEach; the SELECT itself rejects.
    mockExecute.mockRejectedValueOnce(
      new Error('no such table: watched_profiles'),
    );
    const { listWatchedProfiles } = require('./db');

    await expect(listWatchedProfiles()).rejects.toThrow(/db:migrate/);
  });

  it('listProfileSearches projects searches newest-first', async () => {
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          search_id: 'search-9',
          searched_at: '2026-06-02T00:00:00.000Z',
          cheater_checked: 1,
          requester_country: 'br',
        },
        {
          search_id: 'search-7',
          searched_at: '2026-06-01T00:00:00.000Z',
          cheater_checked: 0,
        },
      ],
    });

    const { listProfileSearches } = require('./db');
    const rows = await listProfileSearches(STEAM, 5);

    expect(rows).toEqual([
      {
        searchId: 'search-9',
        searchedAt: '2026-06-02T00:00:00.000Z',
        cheaterChecked: true,
        requesterCountry: 'BR',
      },
      {
        searchId: 'search-7',
        searchedAt: '2026-06-01T00:00:00.000Z',
        cheaterChecked: false,
        requesterCountry: null,
      },
    ]);
    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('FROM searches'),
    );
    const sql = String(select[0]?.sql ?? select[0]);
    // Every recorded search qualifies — no cooldown gate on the inbox
    // side (the bot keeps its own 24h discipline at send time).
    expect(sql).not.toContain('watch_events');
    expect(sql).toContain('JOIN profiles');
    expect(sql).toContain('ORDER BY s.searched_at DESC');
    // Session details come from PK joins plus ONE deliberate coarse-geo
    // exception (owner decision): the 2-letter requester country feeds
    // the inbox flag. Never IP, city, locale or browser language.
    expect(sql).toContain('cheater_results');
    expect(sql).toContain('LEFT JOIN search_meta');
    expect(sql).toContain('requester_country');
    expect(sql).not.toContain('requester_locale');
    expect(sql).not.toContain('requester_browser_language');
    expect(select[0].args).toEqual([STEAM, 5]);
  });

  it('listProfileSearches normalizes the searcher country (null for legacy/unknown)', async () => {
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          search_id: 'search-lower',
          searched_at: '2026-06-03T00:00:00.000Z',
          cheater_checked: 0,
          requester_country: 'br',
        },
        {
          search_id: 'search-wide',
          searched_at: '2026-06-02T00:00:00.000Z',
          cheater_checked: 0,
          requester_country: 'BRA',
        },
        {
          search_id: 'search-null',
          searched_at: '2026-06-01T00:00:00.000Z',
          cheater_checked: 0,
          requester_country: null,
        },
        {
          search_id: 'search-nometa',
          searched_at: '2026-05-31T00:00:00.000Z',
          cheater_checked: 0,
        },
      ],
    });

    const { listProfileSearches } = require('./db');
    const rows = await listProfileSearches(STEAM, 5);

    expect(
      rows.map((row: { requesterCountry: string | null }) => row.requesterCountry),
    ).toEqual(['BR', null, null, null]);
  });

  it('listProfileSearches clamps the limit and validates inputs', async () => {
    const { listProfileSearches } = require('./db');

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(listProfileSearches(STEAM, 500)).resolves.toEqual([]);
    const clamped = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('FROM searches'),
    );
    expect(clamped[0].args).toEqual([STEAM, 50]);

    await expect(listProfileSearches('short')).rejects.toThrow(/17 digits/);
    await expect(listProfileSearches(STEAM, NaN)).rejects.toThrow(/finite/);
    await expect(listProfileSearches(STEAM, 5, 'nope')).rejects.toThrow(
      /since/,
    );
  });

  it('listProfileSearches applies the watch-start floor when given', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });

    const { listProfileSearches } = require('./db');
    await expect(
      listProfileSearches(STEAM, 5, '2026-06-01T12:00:00.000Z'),
    ).resolves.toEqual([]);
    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('FROM searches'),
    );
    const sql = String(select[0]?.sql ?? select[0]);
    // Pre-watch rows never qualify: shared analytics holds lookups from
    // before the watch existed.
    expect(sql).toContain('s.searched_at >= ?');
    expect(select[0].args).toEqual([STEAM, '2026-06-01T12:00:00.000Z', 5]);
  });

  it('countSearchesSince counts searches past the watermark', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ n: 30 }] });

    const { countSearchesSince } = require('./db');
    await expect(
      countSearchesSince(STEAM, '2026-06-01T00:00:00.000Z'),
    ).resolves.toBe(30);
    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('COUNT(*)'),
    );
    const sql = String(select[0]?.sql ?? select[0]);
    // Same source as the inbox read — the two can never disagree on what
    // counts. Search-timestamp cursor (NOT any id): search ids embed
    // wall-clock plus randomness, so they are not strictly ordered.
    expect(sql).toContain('FROM searches');
    expect(sql).toContain('searched_at > ?');
    expect(select[0].args).toEqual([STEAM, '2026-06-01T00:00:00.000Z']);
  });

  it('countSearchesSince composes the watermark cursor with the watch floor', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ n: 4 }] });

    const { countSearchesSince } = require('./db');
    await expect(
      countSearchesSince(
        STEAM,
        '2026-06-01T00:00:00.000Z',
        '2026-05-01T00:00:00.000Z',
      ),
    ).resolves.toBe(4);
    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('COUNT(*)'),
    );
    const sql = String(select[0]?.sql ?? select[0]);
    // Watermark stays strict (>), the watch floor inclusive (>=).
    expect(sql).toContain('searched_at > ?');
    expect(sql).toContain('searched_at >= ?');
    expect(select[0].args).toEqual([
      STEAM,
      '2026-06-01T00:00:00.000Z',
      '2026-05-01T00:00:00.000Z',
    ]);
  });

  it('countSearchesSince counts everything without a watermark', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ n: 7 }] });

    const { countSearchesSince } = require('./db');
    await expect(countSearchesSince(STEAM)).resolves.toBe(7);
    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('COUNT(*)'),
    );
    expect(String(select[0]?.sql ?? select[0])).not.toContain(
      'searched_at > ?',
    );
    expect(select[0].args).toEqual([STEAM]);
  });

  it('countSearchesInMonth counts profile searches since the UTC month start', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ n: 12 }] });

    const { countSearchesInMonth } = require('./db');
    // 2026-06-15 UTC -> window opens 2026-06-01T00:00:00.000Z.
    await expect(
      countSearchesInMonth(STEAM, Date.UTC(2026, 5, 15)),
    ).resolves.toBe(12);
    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('COUNT(*)'),
    );
    const sql = String(select[0]?.sql ?? select[0]);
    expect(sql).toContain('JOIN profiles');
    expect(select[0].args).toEqual([STEAM, '2026-06-01T00:00:00.000Z']);
  });

  it('countSearchesInMonth prefers the watch floor when it is later than month start', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ n: 3 }] });

    const { countSearchesInMonth } = require('./db');
    // Mid-month watch start beats the month start: a first-day confirmer
    // never inherits a pre-watch monthly total.
    await expect(
      countSearchesInMonth(
        STEAM,
        Date.UTC(2026, 5, 15),
        '2026-06-10T00:00:00.000Z',
      ),
    ).resolves.toBe(3);
    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('COUNT(*)'),
    );
    expect(select[0].args).toEqual([STEAM, '2026-06-10T00:00:00.000Z']);
  });

  it('countSearchesInMonth keeps month start when the watch floor is older', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ n: 9 }] });

    const { countSearchesInMonth } = require('./db');
    await expect(
      countSearchesInMonth(
        STEAM,
        Date.UTC(2026, 5, 15),
        '2026-05-20T00:00:00.000Z',
      ),
    ).resolves.toBe(9);
    const select = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('COUNT(*)'),
    );
    expect(select[0].args).toEqual([STEAM, '2026-06-01T00:00:00.000Z']);
  });

  it('countSearchesInMonth validates inputs before touching the client', async () => {
    const { countSearchesInMonth } = require('./db');
    const callsBefore = mockExecute.mock.calls.length;

    await expect(countSearchesInMonth('short')).rejects.toThrow(/17 digits/);
    await expect(countSearchesInMonth(STEAM, NaN)).rejects.toThrow(
      /month clock/,
    );
    await expect(countSearchesInMonth(STEAM, Infinity)).rejects.toThrow(
      /month clock/,
    );
    await expect(
      countSearchesInMonth(STEAM, Date.UTC(2026, 5, 15), 'nope'),
    ).rejects.toThrow(/watchSince/);

    expect(mockExecute.mock.calls.length).toBe(callsBefore);
  });

  it('countSearchesSince validates inputs before touching the client', async () => {
    const { countSearchesSince } = require('./db');
    const callsBefore = mockExecute.mock.calls.length;

    await expect(countSearchesSince('short', null)).rejects.toThrow(
      /17 digits/,
    );
    await expect(countSearchesSince(STEAM, 'nope')).rejects.toThrow(
      /sinceSearchedAt/,
    );
    await expect(countSearchesSince(STEAM, '')).rejects.toThrow(
      /sinceSearchedAt/,
    );
    await expect(countSearchesSince(STEAM, null, 'nope')).rejects.toThrow(
      /watchSince/,
    );

    expect(mockExecute.mock.calls.length).toBe(callsBefore);
  });

  it('hasOpenInviteEvent reports open invites (queued/claimed only)', async () => {
    const { hasOpenInviteEvent } = require('./db');

    mockExecute.mockResolvedValueOnce({ rows: [{ 1: 1 }] });
    await expect(hasOpenInviteEvent(STEAM)).resolves.toBe(true);

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(hasOpenInviteEvent(STEAM)).resolves.toBe(false);

    await expect(hasOpenInviteEvent('short')).rejects.toThrow(/17 digits/);
  });

  it('getWatchedProfile returns the mapped row or null', async () => {
    const { getWatchedProfile } = require('./db');

    mockExecute.mockResolvedValueOnce({ rows: [watchRow()] });
    await expect(getWatchedProfile(STEAM)).resolves.toMatchObject({
      steamId: STEAM,
      status: 'pending',
    });

    mockExecute.mockResolvedValueOnce({ rows: [] });
    await expect(getWatchedProfile(STEAM)).resolves.toBeNull();

    await expect(getWatchedProfile('short')).rejects.toThrow(/17 digits/);
  });

  it('refreshWatchRequest touches only pending rows', async () => {
    const { refreshWatchRequest } = require('./db');

    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });
    await expect(refreshWatchRequest(STEAM)).resolves.toBe(true);

    const update = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE watched_profiles'),
    );
    expect(String(update[0]?.sql ?? update[0])).toContain("status = 'pending'");

    mockExecute.mockResolvedValueOnce({ rowsAffected: 0 });
    await expect(refreshWatchRequest(STEAM)).resolves.toBe(false);

    await expect(refreshWatchRequest('short')).rejects.toThrow(/17 digits/);
  });

  it('refreshWatchRequest overwrites locale when valid, keeps it otherwise', async () => {
    const { refreshWatchRequest } = require('./db');

    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });
    await expect(refreshWatchRequest(STEAM, 'pt-BR')).resolves.toBe(true);
    const withLocale = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('UPDATE watched_profiles'),
    );
    expect(withLocale[0].args).toEqual([expect.any(String), 'pt-BR', STEAM]);

    mockExecute.mockResolvedValueOnce({ rowsAffected: 1 });
    await expect(refreshWatchRequest(STEAM, 'pt-BR!!')).resolves.toBe(true);
    const kept = mockExecute.mock.calls
      .filter((call) =>
        String(call[0]?.sql ?? call[0]).includes('UPDATE watched_profiles'),
      )
      .pop();
    expect(kept[0].args).toEqual([expect.any(String), null, STEAM]);
  });

  it('recordBotHeartbeat upserts the single heartbeat row (id=1, never grows)', async () => {
    const { recordBotHeartbeat } = require('./db');

    await recordBotHeartbeat(true, STEAM);

    const insert = mockExecute.mock.calls.find((call) =>
      String(call[0]?.sql ?? call[0]).includes('INSERT INTO bot_heartbeat'),
    );
    expect(String(insert[0]?.sql ?? insert[0])).toContain(
      'ON CONFLICT(id) DO UPDATE',
    );
    // The upsert maintains disconnected_since atomically in SQL.
    expect(String(insert[0]?.sql ?? insert[0])).toContain(
      'COALESCE(bot_heartbeat.disconnected_since, excluded.beat_at)',
    );
    const args = (insert[0] as { args: unknown[] }).args;
    // [beatAt, connectedFlag=1, steamId, connectedFlag=1, beatAt]
    expect(args[0]).toEqual(expect.any(String));
    expect(args[1]).toBe(1);
    expect(args[2]).toBe(STEAM);
    expect(args[3]).toBe(1);
    expect(args[4]).toBe(args[0]);

    // `connected: false` stores 0 both places and would open the
    // disconnected_since window (gate + ops visibility).
    await recordBotHeartbeat(false, null);
    const second = mockExecute.mock.calls
      .filter((call) =>
        String(call[0]?.sql ?? call[0]).includes('INSERT INTO bot_heartbeat'),
      )
      .pop();
    const secondArgs = (second[0] as { args: unknown[] }).args;
    expect(secondArgs[1]).toBe(0);
    expect(secondArgs[2]).toBeNull();
    expect(secondArgs[3]).toBe(0);
    expect(secondArgs[4]).toBe(secondArgs[0]);
  });

  it('getBotHeartbeat reads the row shape (incl. disconnected_since)', async () => {
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          beat_at: '2026-09-01T00:00:00.000Z',
          connected: 1,
          steam_id: STEAM,
          disconnected_since: null,
        },
      ],
    });
    const { getBotHeartbeat } = require('./db');

    await expect(getBotHeartbeat()).resolves.toEqual({
      beatAt: '2026-09-01T00:00:00.000Z',
      connected: true,
      steamId: STEAM,
      disconnectedSince: null,
    });

    // Sustained-disconnect row: disconnected_since passes through as-is.
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          beat_at: '2026-09-01T00:05:00.000Z',
          connected: 0,
          steam_id: null,
          disconnected_since: '2026-09-01T00:00:00.000Z',
        },
      ],
    });
    await expect(getBotHeartbeat()).resolves.toEqual({
      beatAt: '2026-09-01T00:05:00.000Z',
      connected: false,
      steamId: null,
      disconnectedSince: '2026-09-01T00:00:00.000Z',
    });
  });

  it('getBotHeartbeat returns null when no beat exists yet (fail-open upstream)', async () => {
    mockExecute.mockResolvedValue({ rows: [] });
    const { getBotHeartbeat } = require('./db');

    await expect(getBotHeartbeat()).resolves.toBeNull();
  });
});

describe('issueAntiLoopTokenIfAbsent', () => {
  const STEAM = '76561198000000001';
  const HASH = 'ab'.repeat(32);
  const FUTURE = '2026-12-01T00:00:00.000Z';

  beforeEach(() => {
    jest.resetModules();
    mockExecute.mockClear();
    buildMockClient();
    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    process.env.DATABASE_TOKEN = 'secret-token';
  });

  it('arms the token when the slot is free, in one atomic statement', async () => {
    const { issueAntiLoopTokenIfAbsent } = require('./db');

    mockExecute.mockResolvedValueOnce({ rows: [] }); // PRAGMA foreign_keys
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 1 });
    await expect(
      issueAntiLoopTokenIfAbsent(STEAM, HASH, FUTURE),
    ).resolves.toBe(true);

    // PRAGMA foreign_keys on cold start, then the guarded UPDATE (no
    // separate SELECT — the absence check lives in the WHERE clause, so
    // no read-then-write window exists for a concurrent issuer).
    const update = mockExecute.mock.calls.at(-1)?.[0] as {
      sql: string;
      args: unknown[];
    };
    expect(update.sql).toContain('anti_loop_token_hash IS NULL');
    expect(update.sql).toContain('anti_loop_expires_at <= ?');
    expect(update.args).toEqual([HASH, FUTURE, STEAM, expect.any(String)]);
  });

  it('resolves false when another live token holds the slot (hands off)', async () => {
    const { issueAntiLoopTokenIfAbsent } = require('./db');

    mockExecute.mockResolvedValueOnce({ rows: [] }); // PRAGMA foreign_keys
    mockExecute.mockResolvedValueOnce({ rows: [], rowsAffected: 0 });
    await expect(
      issueAntiLoopTokenIfAbsent(STEAM, HASH, FUTURE),
    ).resolves.toBe(false);
  });

  it('rejects malformed inputs without touching the database', async () => {
    const { issueAntiLoopTokenIfAbsent } = require('./db');

    await expect(issueAntiLoopTokenIfAbsent('nope', HASH, FUTURE)).rejects.toThrow();
    await expect(issueAntiLoopTokenIfAbsent(STEAM, 'not-a-hash', FUTURE)).rejects.toThrow();
    expect(mockExecute).not.toHaveBeenCalled();
  });
});

describe('getWatchDashboardData', () => {
  beforeEach(() => {
    jest.resetModules();
    mockCreateClient.mockReset();
    mockExecute.mockReset();
    mockBatch.mockReset();
    mockClose.mockReset();
    buildMockClient();
    mockExecute.mockResolvedValue({ rows: [] });
    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    process.env.DATABASE_TOKEN = 'secret-token';
  });

  const batchRows = (
    accounts: unknown[],
    watched: unknown[],
    events: unknown[],
    heartbeat: unknown[],
  ) => {
    mockBatch.mockResolvedValue([
      { rows: accounts },
      { rows: watched },
      { rows: events },
      { rows: heartbeat },
    ]);
  };

  it('maps the four reads into funnel dimensions in one batch', async () => {
    batchRows(
      [
        {
          created_at: '2026-09-01T00:00:00.000Z',
          confirmed_at: '2026-09-02T00:00:00.000Z',
          locale: 'pt',
          last_login_at: '2026-09-10T00:00:00.000Z',
        },
      ],
      [
        {
          status: 'active',
          locale: 'pt',
          requested_at: '2026-09-01T00:00:00.000Z',
          activated_at: '2026-09-02T00:00:00.000Z',
        },
      ],
      [
        {
          kind: 'notify',
          status: 'sent',
          created_at: '2026-09-03T00:00:00.000Z',
          sent_at: '2026-09-03T00:01:00.000Z',
        },
      ],
      [{ beat_at: '2026-09-19T00:00:00.000Z', connected: 1 }],
    );
    const { getWatchDashboardData } = require('./db');

    const data = await getWatchDashboardData();

    // One batch call with four statements (single snapshot for the page).
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(mockBatch.mock.calls[0][0]).toHaveLength(4);
    expect(data.accounts).toEqual([
      {
        createdAt: '2026-09-01T00:00:00.000Z',
        confirmedAt: '2026-09-02T00:00:00.000Z',
        locale: 'pt',
        lastLoginAt: '2026-09-10T00:00:00.000Z',
      },
    ]);
    expect(data.watched).toEqual([
      {
        requestedAt: '2026-09-01T00:00:00.000Z',
        activatedAt: '2026-09-02T00:00:00.000Z',
        status: 'active',
        locale: 'pt',
      },
    ]);
    expect(data.events).toEqual([
      {
        kind: 'notify',
        status: 'sent',
        createdAt: '2026-09-03T00:00:00.000Z',
        sentAt: '2026-09-03T00:01:00.000Z',
      },
    ]);
    expect(data.liveness).toEqual({
      beatAt: '2026-09-19T00:00:00.000Z',
      connected: true,
    });
    expect(typeof data.generatedAt).toBe('string');
  });

  it('never selects secret columns (hashes, tokens, sessions)', async () => {
    batchRows([], [], [], []);
    const { getWatchDashboardData } = require('./db');

    await getWatchDashboardData();

    const sql = mockBatch.mock.calls[0][0]
      .map((statement: { sql: string }) => statement.sql)
      .join('\n')
      .toLowerCase();
    expect(sql).not.toContain('token_hash');
    expect(sql).not.toContain('anti_loop');
    expect(sql).not.toContain('password');
    expect(sql).not.toContain('session');
  });

  it('hints db:migrate when the watch tables are missing', async () => {
    mockBatch.mockRejectedValueOnce(new Error('no such table: accounts'));
    const { getWatchDashboardData } = require('./db');

    await expect(getWatchDashboardData()).rejects.toThrow(/db:migrate/);
  });

  it('drops malformed rows and degrades liveness to null', async () => {
    batchRows(
      [
        // Missing created_at: cannot bucket by day, dropped.
        { created_at: null, confirmed_at: null, locale: 'en' },
        { created_at: '2026-09-01T00:00:00.000Z', confirmed_at: 7, locale: 7 },
      ],
      [
        // Unknown status collapses to pending (toWatchedProfile rule).
        {
          status: 'weird',
          locale: null,
          requested_at: '2026-09-01T00:00:00.000Z',
          activated_at: null,
        },
      ],
      [
        // Unknown kind is dropped (never misfiled under another lane).
        {
          kind: 'carrier-pigeon',
          status: 'sent',
          created_at: '2026-09-03T00:00:00.000Z',
          sent_at: null,
        },
      ],
      [],
    );
    const { getWatchDashboardData } = require('./db');

    const data = await getWatchDashboardData();

    expect(data.accounts).toHaveLength(1);
    expect(data.accounts[0]).toEqual({
      createdAt: '2026-09-01T00:00:00.000Z',
      confirmedAt: null,
      locale: null,
      lastLoginAt: null,
    });
    expect(data.watched).toEqual([
      {
        requestedAt: '2026-09-01T00:00:00.000Z',
        activatedAt: null,
        status: 'pending',
        locale: null,
      },
    ]);
    expect(data.events).toEqual([]);
    expect(data.liveness).toBeNull();
  });

  it('passes unknown event statuses through verbatim (client buckets only sent/dropped)', async () => {
    batchRows(
      [],
      [],
      [
        {
          kind: 'notify',
          status: 'mystery-future-status',
          created_at: '2026-09-03T00:00:00.000Z',
          sent_at: null,
        },
      ],
      [],
    );
    const { getWatchDashboardData } = require('./db');

    const data = await getWatchDashboardData();

    expect(data.events).toEqual([
      {
        kind: 'notify',
        status: 'mystery-future-status',
        createdAt: '2026-09-03T00:00:00.000Z',
        sentAt: null,
      },
    ]);
  });

  it('passes the ban_alert lane through (sweep deliveries are panel data too)', async () => {
    batchRows(
      [],
      [],
      [
        {
          kind: 'ban_alert',
          status: 'sent',
          created_at: '2026-09-03T00:00:00.000Z',
          sent_at: '2026-09-03T00:01:00.000Z',
        },
      ],
      [],
    );
    const { getWatchDashboardData } = require('./db');

    const data = await getWatchDashboardData();

    expect(data.events).toEqual([
      {
        kind: 'ban_alert',
        status: 'sent',
        createdAt: '2026-09-03T00:00:00.000Z',
        sentAt: '2026-09-03T00:01:00.000Z',
      },
    ]);
  });
});

describe('login funnel DAL (Steam sign-in instrumentation)', () => {
  beforeEach(() => {
    jest.resetModules();
    mockCreateClient.mockReset();
    mockExecute.mockReset();
    mockBatch.mockReset();
    mockClose.mockReset();
    buildMockClient();
    mockExecute.mockResolvedValue({ rows: [] });
    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    process.env.DATABASE_TOKEN = 'secret-token';
  });

  it('recordLoginFunnelEvent inserts one row with event/session/search (NULLs preserved)', async () => {
    const { recordLoginFunnelEvent } = require('./db');

    await recordLoginFunnelEvent({
      event: 'login_cta_clicked',
      sessionId: 'session-1',
      searchId: 'search-1',
    });

    // Call 0 is getClient's PRAGMA foreign_keys = ON (cold-start connect);
    // the INSERT lands second.
    expect(mockExecute).toHaveBeenCalledTimes(2);
    const call = mockExecute.mock.calls[1][0] as {
      sql: string;
      args: unknown[];
    };
    expect(call.sql).toContain('INSERT INTO login_funnel_events');
    expect(call.args[0]).toBe('login_cta_clicked');
    expect(call.args[1]).toBe('session-1');
    expect(call.args[2]).toBe('search-1');
    expect(typeof call.args[3]).toBe('string');

    await recordLoginFunnelEvent({
      event: 'login_completed',
      sessionId: null,
      searchId: null,
    });
    const nullCall = mockExecute.mock.calls[2][0] as {
      sql: string;
      args: unknown[];
    };
    expect(nullCall.args[1]).toBeNull();
    expect(nullCall.args[2]).toBeNull();
  });

  it('getLoginFunnelStats aggregates per-session conversion in one query', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          cta_events: 5,
          cta_sessions: 3,
          callback_sessions: 2,
          steam_abandon_sessions: 1,
          waiting_sessions: 1,
          waiting_leak_sessions: 0,
          completions: 2,
          completed_sessions: 2,
          unattributed_completions: 0,
        },
      ],
    });
    const { getLoginFunnelStats } = require('./db');

    const stats = await getLoginFunnelStats();

    // Call 0 is the cold-start PRAGMA; the funnel aggregation lands
    // second and the popup read third — two single-row queries for the
    // whole panel (the popup half is isolated: a missing 016 degrades only
    // its own cards, never the funnel above).
    expect(mockExecute).toHaveBeenCalledTimes(3);
    expect(mockExecute.mock.calls[1][0].sql).toContain(
      'FROM login_funnel_events',
    );
    // The intersection guard: completed_sessions is only ever counted
    // within the set of sessions that clicked (rate can't exceed 100%).
    expect(mockExecute.mock.calls[1][0].sql).toMatch(
      /session_id IN \(\s*SELECT session_id FROM login_funnel_events/,
    );
    // And the health signal: unattributed completions counted in SQL too.
    expect(mockExecute.mock.calls[1][0].sql).toContain(
      'AS unattributed_completions',
    );
    // Mid-step columns (017): returns, Steam abandon, waiting entry, leak.
    expect(mockExecute.mock.calls[1][0].sql).toContain(
      'AS callback_sessions',
    );
    expect(mockExecute.mock.calls[1][0].sql).toContain(
      'AS steam_abandon_sessions',
    );
    expect(mockExecute.mock.calls[1][0].sql).toContain('AS waiting_sessions');
    expect(mockExecute.mock.calls[1][0].sql).toContain(
      'AS waiting_leak_sessions',
    );
    expect(stats).toEqual({
      ctaEvents: 5,
      ctaSessions: 3,
      callbackSessions: 2,
      steamAbandonSessions: 1,
      waitingSessions: 1,
      waitingLeakSessions: 0,
      completions: 2,
      completedSessions: 2,
      unattributedCompletions: 0,
      conversionRate: (2 / 3) * 100,
      // Popup read shares the call (default mock rows → zeros here; the
      // dedicated popup tests below pin the mapping).
      popup: {
        popupShown: 0,
        popupShownSessions: 0,
        popupClicks: 0,
        popupClickSessions: 0,
        popupAttributedSignins: 0,
        popupConversionRate: null,
      },
      generatedAt: expect.any(String),
    });
  });

  it('getLoginFunnelStats reports a null rate (not 0%) with no CTA sessions yet', async () => {
    // Empty table: SUMs come back NULL, COUNTs 0 — all coalesce to 0 and
    // the rate stays null ("no data", not "zero").
    mockExecute.mockResolvedValueOnce({ rows: [{}] });
    const { getLoginFunnelStats } = require('./db');

    const stats = await getLoginFunnelStats();

    expect(stats.ctaEvents).toBe(0);
    expect(stats.ctaSessions).toBe(0);
    expect(stats.callbackSessions).toBe(0);
    expect(stats.steamAbandonSessions).toBe(0);
    expect(stats.waitingSessions).toBe(0);
    expect(stats.waitingLeakSessions).toBe(0);
    expect(stats.completions).toBe(0);
    expect(stats.completedSessions).toBe(0);
    expect(stats.unattributedCompletions).toBe(0);
    expect(stats.conversionRate).toBeNull();
  });

  it('getLoginFunnelStats hints db:migrate when the funnel table is missing', async () => {
    // First execute is the cold-start PRAGMA (must succeed); the GROUP BY
    // is what hits the missing table.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockRejectedValueOnce(
      new Error('no such table: login_funnel_events'),
    );
    const { getLoginFunnelStats } = require('./db');

    await expect(getLoginFunnelStats()).rejects.toThrow(/db:migrate/);
  });

  it('recordLoginPopupEvent inserts into the popup table (never the navbar funnel)', async () => {
    const { recordLoginPopupEvent } = require('./db');

    await recordLoginPopupEvent({
      event: 'login_popup_shown',
      sessionId: 'session-1',
      searchId: null,
    });

    // Call 0 is the cold-start PRAGMA; the INSERT lands second.
    expect(mockExecute).toHaveBeenCalledTimes(2);
    const call = mockExecute.mock.calls[1][0] as {
      sql: string;
      args: unknown[];
    };
    expect(call.sql).toContain('INSERT INTO login_popup_events');
    expect(call.sql).not.toContain('login_funnel_events');
    expect(call.args[0]).toBe('login_popup_shown');
    expect(call.args[1]).toBe('session-1');
    expect(call.args[2]).toBeNull();
    expect(typeof call.args[3]).toBe('string');
  });

  it('getLoginPopupStats maps the temporal attribution join', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          popup_shown: 10,
          popup_shown_sessions: 7,
          popup_clicks: 4,
          popup_click_sessions: 3,
          popup_attributed_signins: 1,
        },
      ],
    });
    const { getLoginPopupStats } = require('./db');

    const stats = await getLoginPopupStats();

    expect(mockExecute.mock.calls[1][0].sql).toContain(
      'FROM login_popup_events p',
    );
    // Temporal join (not bare intersection): the completion must strictly
    // FOLLOW the click, read from the funnel completions table.
    expect(mockExecute.mock.calls[1][0].sql).toContain('f.created_at > p.created_at');
    expect(mockExecute.mock.calls[1][0].sql).toContain('login_funnel_events f');
    expect(stats).toEqual({
      popupShown: 10,
      popupShownSessions: 7,
      popupClicks: 4,
      popupClickSessions: 3,
      popupAttributedSignins: 1,
      popupConversionRate: (1 / 3) * 100,
    });
  });

  it('getLoginFunnelStats degrades only the popup cards when 016 is pending (015 reads fine)', async () => {
    // The real rollout shape: navbar table exists, popup table missing.
    // The whole panel must NOT null out — only popup cards go to zeros.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({
      rows: [
        {
          cta_events: 5,
          cta_sessions: 3,
          completions: 2,
          completed_sessions: 2,
          unattributed_completions: 0,
        },
      ],
    });
    mockExecute.mockRejectedValueOnce(
      new Error('no such table: login_popup_events'),
    );
    const { getLoginFunnelStats } = require('./db');

    const stats = await getLoginFunnelStats();

    expect(stats.ctaEvents).toBe(5);
    expect(stats.conversionRate).toBe((2 / 3) * 100);
    expect(stats.popup).toEqual({
      popupShown: 0,
      popupShownSessions: 0,
      popupClicks: 0,
      popupClickSessions: 0,
      popupAttributedSignins: 0,
      popupConversionRate: null,
    });
  });

  it('getLoginPopupStats still throws transport failures (only missing-schema degrades)', async () => {
    // Fail-open null for the whole panel lives in the dashboard route —
    // the DAL must not swallow a dead connection into plausible zeros.
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockRejectedValueOnce(new Error('socket hang up'));
    const { getLoginPopupStats } = require('./db');

    await expect(getLoginPopupStats()).rejects.toThrow('socket hang up');
  });
});

describe('modal engagement DAL (SponsorMe / SupportMe / login-prompt)', () => {
  beforeEach(() => {
    jest.resetModules();
    mockCreateClient.mockReset();
    mockExecute.mockReset();
    mockBatch.mockReset();
    mockClose.mockReset();
    buildMockClient();
    mockExecute.mockResolvedValue({ rows: [] });
    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    process.env.DATABASE_TOKEN = 'secret-token';
  });

  it('recordModalEvent inserts one row with modal/event/timestamp (no identifiers)', async () => {
    const { recordModalEvent } = require('./db');

    await recordModalEvent({ modal: 'sponsor', event: 'cta_clicked' });

    // Call 0 is getClient's PRAGMA foreign_keys = ON (cold-start connect);
    // the INSERT lands second.
    expect(mockExecute).toHaveBeenCalledTimes(2);
    const call = mockExecute.mock.calls[1][0] as {
      sql: string;
      args: unknown[];
    };
    expect(call.sql).toContain('INSERT INTO modal_events');
    expect(call.args[0]).toBe('sponsor');
    expect(call.args[1]).toBe('cta_clicked');
    expect(typeof call.args[2]).toBe('string');
    expect(call.args).toHaveLength(3);
  });

  it('getModalStats aggregates GROUP BY pairs with zero-fill in one query', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({
      rows: [
        { modal: 'sponsor', event: 'shown', n: 10 },
        { modal: 'sponsor', event: 'cta_clicked', n: 3 },
        { modal: 'sponsor', event: 'closed', n: 5 },
        { modal: 'sponsor', event: 'dismissed', n: 2 },
        { modal: 'support', event: 'shown', n: 7 },
        { modal: 'support', event: 'cta_clicked', n: 1 },
        { modal: 'support', event: 'closed', n: 4 },
        { modal: 'support', event: 'dismissed', n: 2 },
        { modal: 'login_prompt', event: 'shown', n: 12 },
        { modal: 'login_prompt', event: 'cta_clicked', n: 4 },
        { modal: 'login_prompt', event: 'closed', n: 6 },
        { modal: 'login_prompt', event: 'dismissed', n: 2 },
      ],
    });
    const { getModalStats } = require('./db');

    const stats = await getModalStats();

    // Call 0 is the cold-start PRAGMA; the aggregation lands second — one
    // GROUP BY query for all three sections (single snapshot).
    expect(mockExecute).toHaveBeenCalledTimes(2);
    expect(mockExecute.mock.calls[1][0].sql).toContain(
      'FROM modal_events GROUP BY modal, event',
    );
    expect(stats).toEqual({
      sponsor: { shown: 10, ctaClicks: 3, closed: 5, dismissed: 2 },
      support: { shown: 7, ctaClicks: 1, closed: 4, dismissed: 2 },
      loginPrompt: { shown: 12, ctaClicks: 4, closed: 6, dismissed: 2 },
      generatedAt: expect.any(String),
    });
  });

  it('getModalStats zero-fills missing pairs on an empty table', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockResolvedValueOnce({ rows: [] });
    const { getModalStats } = require('./db');

    const stats = await getModalStats();

    expect(stats.sponsor).toEqual({
      shown: 0,
      ctaClicks: 0,
      closed: 0,
      dismissed: 0,
    });
    expect(stats.support).toEqual({
      shown: 0,
      ctaClicks: 0,
      closed: 0,
      dismissed: 0,
    });
    expect(stats.loginPrompt).toEqual({
      shown: 0,
      ctaClicks: 0,
      closed: 0,
      dismissed: 0,
    });
  });

  it('getModalStats hints db:migrate when the modal table is missing', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockRejectedValueOnce(
      new Error('no such table: modal_events'),
    );
    const { getModalStats } = require('./db');

    await expect(getModalStats()).rejects.toThrow(/db:migrate/);
  });

  it('readModalStatsIsolated degrades a missing table to zeros (dashboard keeps rendering)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockRejectedValueOnce(
      new Error('no such table: modal_events'),
    );
    const { readModalStatsIsolated } = require('./db');

    const stats = await readModalStatsIsolated();

    expect(stats.sponsor.shown).toBe(0);
    expect(stats.support.closed).toBe(0);
    expect(stats.loginPrompt.dismissed).toBe(0);
  });

  it('readModalStatsIsolated still throws transport failures (only missing-schema degrades)', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [] });
    mockExecute.mockRejectedValueOnce(new Error('socket hang up'));
    const { readModalStatsIsolated } = require('./db');

    await expect(readModalStatsIsolated()).rejects.toThrow('socket hang up');
  });
});

describe('dashboard fast path (aggregates + capped history)', () => {
  beforeEach(() => {
    jest.resetModules();
    mockCreateClient.mockReset();
    mockExecute.mockReset();
    mockBatch.mockReset();
    mockClose.mockReset();
    buildMockClient();
    mockExecute.mockResolvedValue({ rows: [] });
    process.env.DATABASE_URL = 'libsql://demo-org.turso.io';
    process.env.DATABASE_TOKEN = 'secret-token';
  });

  const batchStatsRows = () => {
    mockBatch.mockResolvedValue([
      // summary
      {
        rows: [
          {
            total: 6231,
            unique_profiles: 6000,
            private_lists: 10,
            gc_matches: 20,
            avg_duration_ms: 1500,
          },
        ],
      },
      // friends totals (dedicated single-scan statement, same snapshot)
      { rows: [{ total_friends: 84000, unique_friends: 9000 }] },
      // timestamps
      { rows: [{ searched_at: '2026-09-30T00:00:13.840Z' }] },
      // locale / browser / device / country maps
      { rows: [{ k: 'en', n: 6000 }] },
      { rows: [{ k: 'en-us', n: 5900 }] },
      { rows: [{ k: 'desktop', n: 6000 }] },
      { rows: [{ k: 'us', n: 5900 }] },
      // cheater rows
      {
        rows: [
          {
            searched_at: '2026-09-30T00:00:13.840Z',
            steam_id: '76561198000000001',
            nickname: 'Alice',
            gc_name: null,
            country_code: 'BR',
            steam_url: null,
            friend_count: 3,
            score: 70,
            banned: 1,
            computed_at: '2026-09-30T00:01:00.000Z',
          },
        ],
      },
      // games (single-scan union of volume + engagement top-20s)
      {
        rows: [
          { name: 'Counter-Strike 2', total_hours: 50000, profile_count: 2000 },
          { name: 'Dota 2', total_hours: 8000, profile_count: 100 },
        ],
      },
      // game totals
      { rows: [{ total: 6231, cs: 100 }] },
      // locations (COUNT alias is `n`, like every aggregate above)
      { rows: [{ location: '{"cityName":"Sao Paulo"}', n: 5 }] },
      // top profiles / top friends
      {
        rows: [
          {
            steam_id: '76561198000000001',
            nickname: 'Alice',
            gc_name: null,
            country_code: 'BR',
            n: 4,
          },
        ],
      },
      {
        rows: [
          {
            steam_id: '76561198000000009',
            nickname: 'Zed',
            gc_name: null,
            country_code: null,
            n: 9,
          },
        ],
      },
    ]);
  };

  it('DASHBOARD_HISTORY_LIMIT is the product window (route + note agree)', async () => {
    // Pins the real value (the route test can only pin that the route
    // forwards the constant — its mock defines the constant itself).
    const { DASHBOARD_HISTORY_LIMIT, DASHBOARD_HISTORY_LIMIT_MAX } =
      require('./db');

    expect(DASHBOARD_HISTORY_LIMIT).toBe(500);
    expect(DASHBOARD_HISTORY_LIMIT_MAX).toBe(1500);
  });

  it('getDashboardStats maps one batch into the dashboard shape', async () => {
    batchStatsRows();
    const { getDashboardStats } = require('./db');

    const stats = await getDashboardStats();

    // One batch call with thirteen statements (single snapshot for the page).
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(mockBatch.mock.calls[0][0]).toHaveLength(13);
    expect(stats.summary).toEqual({
      totalSearches: 6231,
      uniqueProfiles: 6000,
      uniqueFriends: 9000,
      totalFriends: 84000,
      privateListSearches: 10,
      gcMatches: 20,
      avgDurationMs: 1500,
    });
    expect(stats.searchTimestamps).toEqual(['2026-09-30T00:00:13.840Z']);
    expect(stats.localeCounts).toEqual({ en: 6000 });
    expect(stats.countryCounts).toEqual({ us: 5900 });
    expect(stats.cheaterRows).toEqual([
      {
        searchedAt: '2026-09-30T00:00:13.840Z',
        steamId: '76561198000000001',
        nickname: 'Alice',
        gcName: null,
        countryCode: 'BR',
        steamUrl: null,
        friendCount: 3,
        score: 70,
        bannedFriendsCount: 1,
        computedAt: '2026-09-30T00:01:00.000Z',
      },
    ]);
    expect(stats.games).toEqual([
      { name: 'Counter-Strike 2', totalHours: 50000, profilesCount: 2000 },
      { name: 'Dota 2', totalHours: 8000, profilesCount: 100 },
    ]);
    expect(stats.totalProfilesForGames).toBe(6231);
    expect(stats.csActiveCount).toBe(100);
    expect(stats.locations).toEqual([
      { location: '{"cityName":"Sao Paulo"}', count: 5 },
    ]);
    expect(stats.topProfiles).toEqual([
      {
        steamId: '76561198000000001',
        nickname: 'Alice',
        gcName: null,
        countryCode: 'BR',
        count: 4,
      },
    ]);
    expect(stats.topFriends).toEqual([
      {
        steamId: '76561198000000009',
        nickname: 'Zed',
        gcName: null,
        countryCode: null,
        count: 9,
      },
    ]);
    expect(typeof stats.generatedAt).toBe('string');
  });

  it('getDashboardStats degrades an empty database to zeros (not null)', async () => {
    // Thirteen empty row-sets (one per batched statement): SUMs come back
    // NULL, COUNTs 0 — all coalesce to 0 and the shape stays complete.
    // (COUNT without GROUP BY always yields one row, so the friends-agg
    // leg is [{}] too, not [].)
    mockBatch.mockResolvedValue([
      { rows: [{}] },
      { rows: [{}] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [{}] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
    ]);
    const { getDashboardStats } = require('./db');

    const stats = await getDashboardStats();

    expect(stats.summary.totalSearches).toBe(0);
    expect(stats.summary.avgDurationMs).toBeNull();
    expect(stats.searchTimestamps).toEqual([]);
    expect(stats.cheaterRows).toEqual([]);
    expect(stats.topProfiles).toEqual([]);
  });

  it('getDashboardStats hints db:migrate when the tables are missing', async () => {
    mockBatch.mockRejectedValueOnce(new Error('no such table: searches'));
    const { getDashboardStats } = require('./db');

    await expect(getDashboardStats()).rejects.toThrow(/db:migrate/);
  });

  it('getDashboardStats memoizes the snapshot for 5min (one batch per TTL window)', async () => {
    batchStatsRows();
    const { getDashboardStats } = require('./db');

    const first = await getDashboardStats();
    const second = await getDashboardStats();

    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it('getDashboardStats refetches after the TTL expires', async () => {
    batchStatsRows();
    const { getDashboardStats } = require('./db');

    await getDashboardStats();
    expect(mockBatch).toHaveBeenCalledTimes(1);

    const nowSpy = jest
      .spyOn(Date, 'now')
      .mockReturnValue(Date.now() + 301_000);
    try {
      await getDashboardStats();
    } finally {
      nowSpy.mockRestore();
    }

    expect(mockBatch).toHaveBeenCalledTimes(2);
  });

  it('concurrent getDashboardStats calls share one inflight batch (single-flight)', async () => {
    batchStatsRows();
    const { getDashboardStats } = require('./db');

    const [first, second] = await Promise.all([
      getDashboardStats(),
      getDashboardStats(),
    ]);

    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it('getDashboardStats never caches failures (a down DB retries next load)', async () => {
    mockBatch.mockRejectedValueOnce(new Error('no such table: searches'));
    batchStatsRows();
    const { getDashboardStats } = require('./db');

    await expect(getDashboardStats()).rejects.toThrow(/db:migrate/);
    const stats = await getDashboardStats();

    expect(mockBatch).toHaveBeenCalledTimes(2);
    expect(stats.summary.totalSearches).toBe(6231);
  });

  it('releases a hung stats read after the driver timeout (no forever-null instance)', async () => {
    // A driver that never settles must not pin dashboardStatsInflight
    // forever: the backstop rejects, clears the inflight, and the next
    // load starts a fresh batch (failures are never cached).
    mockBatch.mockReturnValue(new Promise(() => {}));
    const { getDashboardStats, DASHBOARD_STATS_DRIVER_TIMEOUT_MS } =
      require('./db');

    jest.useFakeTimers();
    try {
      const pending = getDashboardStats();
      const assertion = expect(pending).rejects.toThrow(/timed out/);
      await jest.advanceTimersByTimeAsync(DASHBOARD_STATS_DRIVER_TIMEOUT_MS);
      await assertion;
    } finally {
      jest.useRealTimers();
    }

    batchStatsRows();
    const stats = await getDashboardStats();

    expect(mockBatch).toHaveBeenCalledTimes(2);
    expect(stats.summary.totalSearches).toBe(6231);
  });

  it('does not cache a stale inflight result when clearDashboardStatsCache runs mid-flight', async () => {
    let resolveStale!: (value: unknown) => void;
    const stalePromise = new Promise((resolve) => {
      resolveStale = resolve;
    });
    mockBatch.mockReturnValueOnce(stalePromise);
    batchStatsRows();

    const { getDashboardStats, clearDashboardStatsCache } = require('./db');

    const staleCall = getDashboardStats();
    // Wait a tick so the inflight batch is registered after getClient().
    await new Promise((resolve) => setImmediate(resolve));
    clearDashboardStatsCache();

    // Start a fresh read while the stale one is still unresolved.
    const freshCall = getDashboardStats();

    // Resolve the stale batch with distinct counts; it must NOT overwrite
    // the cache or clobber the fresh inflight call.
    resolveStale([
      {
        rows: [
          {
            total: 1,
            unique_profiles: 1,
            private_lists: 0,
            gc_matches: 0,
            avg_duration_ms: null,
          },
        ],
      },
      { rows: [{ total_friends: 0, unique_friends: 0 }] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [{ total: 1, cs: 0 }] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
    ]);

    const [staleStats, freshStats] = await Promise.all([staleCall, freshCall]);
    expect(staleStats.summary.totalSearches).toBe(1);
    expect(freshStats.summary.totalSearches).toBe(6231);

    // Subsequent cached read must return the fresh snapshot, never the stale one.
    const cached = await getDashboardStats();
    expect(cached.summary.totalSearches).toBe(6231);
    expect(mockBatch).toHaveBeenCalledTimes(2);
  });

  it('getDashboardHistory caps newest-first without the games leg', async () => {
    mockBatch.mockResolvedValue([
      {
        rows: [
          {
            id: 's2',
            searched_at: '2026-09-30T00:01:00.000Z',
            steam_id: '76561198000000002',
            steam_url: null,
            nickname: 'Bob',
            gc_name: null,
            country_code: null,
            state_code: null,
            city_id: null,
            is_cs_active: null,
            duration_ms: null,
            requester_locale: null,
            requester_country: null,
            requester_browser_language: null,
            device: null,
            friends_visibility: null,
          },
        ],
      },
      { rows: [] },
      { rows: [] },
      { rows: [] },
    ]);
    const { getDashboardHistory } = require('./db');

    const records = await getDashboardHistory(100);

    // One batch call with four statements (main + friends + locations +
    // cheaters — no games_snapshot leg by design).
    expect(mockBatch).toHaveBeenCalledTimes(1);
    expect(mockBatch.mock.calls[0][0]).toHaveLength(4);
    expect(mockBatch.mock.calls[0][0][0].args).toEqual([100]);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      id: 's2',
      friends: [],
      gamesSnapshot: null,
      locationGuess: null,
      cheater: null,
    });
  });

  it('getDashboardHistory clamps the limit (never unbounded, never zero)', async () => {
    mockBatch.mockResolvedValue([
      { rows: [] },
      { rows: [] },
      { rows: [] },
      { rows: [] },
    ]);
    const { getDashboardHistory, DASHBOARD_HISTORY_LIMIT } = require('./db');

    await getDashboardHistory(0);
    expect(mockBatch.mock.calls[0][0][0].args).toEqual([1]);

    await getDashboardHistory(10 ** 9);
    expect(mockBatch.mock.calls[1][0][0].args).toEqual([1500]);

    await getDashboardHistory();
    expect(mockBatch.mock.calls[2][0][0].args).toEqual([
      DASHBOARD_HISTORY_LIMIT,
    ]);
  });
});

describe('parseHistoryCursor (opaque page bookmark)', () => {
  const { parseHistoryCursor } = require('./db');

  it('parses a well-formed bookmark', () => {
    expect(
      parseHistoryCursor('2026-09-30T00:00:00.000Z|1788564056404-tzx2nt'),
    ).toEqual({
      searchedAt: '2026-09-30T00:00:00.000Z',
      searchId: '1788564056404-tzx2nt',
    });
  });

  it('treats null, undefined and empty as the first page', () => {
    expect(parseHistoryCursor(null)).toBeNull();
    expect(parseHistoryCursor(undefined)).toBeNull();
    expect(parseHistoryCursor('')).toBeNull();
  });

  it('rejects garbage (no separator, bad date, empty id)', () => {
    expect(parseHistoryCursor('garbage')).toBeNull();
    expect(parseHistoryCursor('|s1')).toBeNull();
    expect(parseHistoryCursor('2026-09-30T00:00:00.000Z|')).toBeNull();
    expect(parseHistoryCursor('not-a-date|s1')).toBeNull();
  });

  it('rejects Date.parse-able but non-ISO text (SQL compares lexicographically)', () => {
    // Date.parse understands this; the keyset comparison would silently
    // mis-page on it. The writer only ever emits toISOString().
    expect(parseHistoryCursor('next Tuesday|s1')).toBeNull();
    expect(parseHistoryCursor('30/09/2026 00:00:00|s1')).toBeNull();
  });

  it('rejects non-Zulu offsets (cursors are only ever server-built Zulu)', () => {
    expect(parseHistoryCursor('2026-09-30T00:00:00+02:00|s1')).toBeNull();
  });

  it('rejects absurdly long ids (real ids are ~20 chars)', () => {
    expect(
      parseHistoryCursor(`2026-09-30T00:00:00.000Z|${'s'.repeat(65)}`),
    ).toBeNull();
    expect(
      parseHistoryCursor(`2026-09-30T00:00:00.000Z|${'s'.repeat(64)}`),
    ).not.toBeNull();
  });
});

describe('isSearcherColumnMissing (020-pending predicate)', () => {
  const { isSearcherColumnMissing } = require('./db');

  it('matches the missing-column shape (with or without the schema hint rewrite)', () => {
    expect(
      isSearcherColumnMissing(
        new Error('table searches has no column named: searcher_steam_id'),
      ),
    ).toBe(true);
    expect(
      isSearcherColumnMissing(
        new Error(
          'Analytics database schema is missing — run `pnpm run db:migrate` first. (Original DB error: table searches has no column named: searcher_steam_id)',
        ),
      ),
    ).toBe(true);
  });

  it('rejects unrelated failures — even ones naming the column', () => {
    // A constraint/txn failure that mentions the column must NOT trigger
    // the anonymous/degraded fallback: that path is for a pending
    // migration only.
    expect(
      isSearcherColumnMissing(
        new Error('SQLITE_CONSTRAINT: CHECK failed: searcher_steam_id IS NULL'),
      ),
    ).toBe(false);
    expect(isSearcherColumnMissing(new Error('db down'))).toBe(false);
    expect(isSearcherColumnMissing(new Error('no such table: searches'))).toBe(
      false,
    );
    expect(isSearcherColumnMissing(null)).toBe(false);
    expect(isSearcherColumnMissing('searcher_steam_id')).toBe(false);
  });
});
