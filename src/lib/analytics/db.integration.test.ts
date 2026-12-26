/**
 * @jest-environment node
 */

/**
 * Real-SQL integration coverage for the Turso DAL.
 *
 * db.test.ts mocks @libsql/client, so it can never catch a typo'd column, a
 * broken FK, or a statement that only fails against a real engine. This file
 * runs the actual 001_init.sql schema on a real embedded libSQL engine
 * (`file::memory:`) and exercises recordSearch → getSearchRecords →
 * attachCheaterProbability for real — plus ON DELETE CASCADE, which is only
 * observable with a live database and FK enforcement on.
 *
 * Important: this file must NOT mock '@libsql/client'. The migration is
 * applied THROUGH db.ts's own memoized client (executeForTests), so the
 * schema, the writes and the reads all share one connection and one database.
 *
 * The module is never reset here: the client stays alive for the whole suite
 * and each test starts from a clean slate (beforeEach deletes searches, which
 * cascades into every child table and re-exercises the FK at the same time).
 */
import fs from 'fs';
import path from 'path';

import splitSqlStatements from './sqlStatements';
import { MODAL_EVENTS, MODAL_KINDS } from './types';

const MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '001_init.sql'),
  'utf8',
);

const WATCH_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '002_watch_bot.sql'),
  'utf8',
);

const WATCH_ATTEMPTS_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '003_watch_attempts.sql'),
  'utf8',
);

const WATCH_INVITE_UNIQUE_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '004_watch_invite_open_unique.sql'),
  'utf8',
);

const WATCH_ACCOUNTS_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '005_watch_accounts.sql'),
  'utf8',
);

const WATCH_TOKEN_UNIQUE_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '006_accounts_confirm_token_unique.sql'),
  'utf8',
);

const WATCH_EXPIRE_NOTICE_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '008_accounts_expire_notice.sql'),
  'utf8',
);

const INBOX_INDEX_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '009_inbox_search_indexes.sql'),
  'utf8',
);

const ACCOUNTS_LAST_LOGIN_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '010_accounts_last_login.sql'),
  'utf8',
);

const BOT_HEARTBEAT_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '011_bot_heartbeat.sql'),
  'utf8',
);

const FRIENDS_VISIBILITY_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '014_search_meta_friends_visibility.sql'),
  'utf8',
);

const LOGIN_FUNNEL_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '015_login_funnel_events.sql'),
  'utf8',
);

const LOGIN_POPUP_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '016_login_popup_events.sql'),
  'utf8',
);

const LOGIN_FUNNEL_MID_STEPS_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '017_login_funnel_mid_steps.sql'),
  'utf8',
);

const MODAL_EVENTS_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '018_modal_events.sql'),
  'utf8',
);

const DASHBOARD_STATS_INDEXES_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '019_dashboard_stats_indexes.sql'),
  'utf8',
);

const SEARCHER_STEAM_ID_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '020_searcher_steam_id.sql'),
  'utf8',
);

const HISTORY_ONLY_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '021_accounts_history_only.sql'),
  'utf8',
);

const BAN_WATCH_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '012_ban_watch.sql'),
  'utf8',
);

const BAN_WATCH_SWEEP_INDEX_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '013_ban_watch_sweep_index.sql'),
  'utf8',
);

const PROFILES_STEAM_ID_INDEX_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '016_profiles_steam_id_index.sql'),
  'utf8',
);

const BAN_WATCH_ALERT_STATE_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '022_ban_watch_alert_state.sql'),
  'utf8',
);

const PLAYER_CHEATER_VERDICTS_MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, 'migrations', '023_player_cheater_verdicts.sql'),
  'utf8',
);

// In-memory: one connection, one database, nothing to clean up afterwards.
const DATABASE_URL = 'file::memory:';

jest.setTimeout(30000);

type DbApi = {
  executeForTests: (
    sql: string,
    args?: (string | number | null)[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
  closeClientForTests: () => Promise<void>;
  recordSearch: typeof import('./db').recordSearch;
  getSearchRecords: typeof import('./db').getSearchRecords;
  attachCheaterProbability: typeof import('./db').attachCheaterProbability;
  createWatchRequest: typeof import('./db').createWatchRequest;
  activateWatch: typeof import('./db').activateWatch;
  deactivateWatch: typeof import('./db').deactivateWatch;
  removeWatchAndAccount: typeof import('./db').removeWatchAndAccount;
  deleteAccount: typeof import('./db').deleteAccount;
  getWatchStatus: typeof import('./db').getWatchStatus;
  getWatchedProfile: typeof import('./db').getWatchedProfile;
  hasOpenInviteEvent: typeof import('./db').hasOpenInviteEvent;
  refreshWatchRequest: typeof import('./db').refreshWatchRequest;
  recordEventAttempt: typeof import('./db').recordEventAttempt;
  listWatchedProfiles: typeof import('./db').listWatchedProfiles;
  enqueueEvent: typeof import('./db').enqueueEvent;
  claimNextQueuedEvents: typeof import('./db').claimNextQueuedEvents;
  markEventSent: typeof import('./db').markEventSent;
  markEventDropped: typeof import('./db').markEventDropped;
  resetStaleClaims: typeof import('./db').resetStaleClaims;
  countInvitesSentSince: typeof import('./db').countInvitesSentSince;
  countSearchesSince: typeof import('./db').countSearchesSince;
  countSearchesInMonth: typeof import('./db').countSearchesInMonth;
  listProfileSearches: typeof import('./db').listProfileSearches;
  listSearcherSearches: typeof import('./db').listSearcherSearches;
  parseHistoryCursor: typeof import('./db').parseHistoryCursor;
  purgeExpiredSearcherLinks: typeof import('./db').purgeExpiredSearcherLinks;
  isWithinCooldown: typeof import('./db').isWithinCooldown;
  recordLogin: typeof import('./db').recordLogin;
  recordLoginFunnelEvent: typeof import('./db').recordLoginFunnelEvent;
  getLoginFunnelStats: typeof import('./db').getLoginFunnelStats;
  getDashboardStats: typeof import('./db').getDashboardStats;
  getDashboardHistory: typeof import('./db').getDashboardHistory;
  clearDashboardStatsCache: typeof import('./db').clearDashboardStatsCache;
  recordLoginPopupEvent: typeof import('./db').recordLoginPopupEvent;
  getLoginPopupStats: typeof import('./db').getLoginPopupStats;
  recordModalEvent: typeof import('./db').recordModalEvent;
  getModalStats: typeof import('./db').getModalStats;
  ensureActiveWatch: typeof import('./db').ensureActiveWatch;
  hashConfirmToken: typeof import('./db').hashConfirmToken;
  createAccount: typeof import('./db').createAccount;
  getAccount: typeof import('./db').getAccount;
  issueConfirmToken: typeof import('./db').issueConfirmToken;
  consumeConfirmToken: typeof import('./db').consumeConfirmToken;
  getAccountByConfirmTokenHash: typeof import('./db').getAccountByConfirmTokenHash;
  listExpiredUnnoticedConfirms: typeof import('./db').listExpiredUnnoticedConfirms;
  markExpireNoticed: typeof import('./db').markExpireNoticed;
  recordBotHeartbeat: typeof import('./db').recordBotHeartbeat;
  getBotHeartbeat: typeof import('./db').getBotHeartbeat;
  clearConfirmToken: typeof import('./db').clearConfirmToken;
  issueConfirmTokenIfAbsent: typeof import('./db').issueConfirmTokenIfAbsent;
  createBanSubscription: typeof import('./db').createBanSubscription;
  listUnnotifiedBanSubscriptions: typeof import('./db').listUnnotifiedBanSubscriptions;
  listBanAlertsForSubscriber: typeof import('./db').listBanAlertsForSubscriber;
  getBanSubscriptionById: typeof import('./db').getBanSubscriptionById;
  recordBanReveal: typeof import('./db').recordBanReveal;
  upsertVerifiedCheaterVerdict: typeof import('./db').upsertVerifiedCheaterVerdict;
  getVerifiedCheaterVerdict: typeof import('./db').getVerifiedCheaterVerdict;
  getVerifiedCheaterVerdictsBatch: typeof import('./db').getVerifiedCheaterVerdictsBatch;
};

/**
 * Drives a profile through the full click-to-activate chain on real SQL:
 * account + pending watch + issued token, consumed immediately. After
 * this, activateWatch passes the confirmation gate. Idempotent pieces
 * (INSERT OR IGNORE / DO NOTHING) make it safe to call on rows the test
 * already created; issue overwrites any outstanding token by design.
 */
const confirmProfileForTests = async (
  api: Pick<
    DbApi,
    | 'createAccount'
    | 'createWatchRequest'
    | 'issueConfirmToken'
    | 'consumeConfirmToken'
    | 'hashConfirmToken'
  >,
  steamId: string,
): Promise<void> => {
  await api.createAccount(steamId);
  await api.createWatchRequest(steamId);
  const token = `confirm-${steamId}`;
  await api.issueConfirmToken(
    steamId,
    api.hashConfirmToken(token),
    '2030-01-01T00:00:00.000Z',
  );
  await api.consumeConfirmToken(api.hashConfirmToken(token));
};

describe('analytics db integration against real libSQL', () => {
  const originalEnv = { ...process.env };
  let db: DbApi;

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    delete process.env.DATABASE_TOKEN;

    db = require('./db') as DbApi;
    for (const statement of splitSqlStatements(MIGRATION_SQL)) {
      await db.executeForTests(statement);
    }
    // Epic 1 tables under test below. Applied exactly like production does
    // (fresh file through the same splitter), so a syntax slip in
    // 002_watch_bot.sql fails here, not on Turso.
    for (const statement of splitSqlStatements(WATCH_MIGRATION_SQL)) {
      await db.executeForTests(statement);
    }
    for (const statement of splitSqlStatements(WATCH_ATTEMPTS_MIGRATION_SQL)) {
      await db.executeForTests(statement);
    }
    for (const statement of splitSqlStatements(
      WATCH_INVITE_UNIQUE_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    for (const statement of splitSqlStatements(
      WATCH_ACCOUNTS_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    for (const statement of splitSqlStatements(
      WATCH_TOKEN_UNIQUE_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    // 008 carries the expiry-notice marker column (validated on a real
    // engine here, like every migration above).
    for (const statement of splitSqlStatements(
      WATCH_EXPIRE_NOTICE_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    // 009 carries the inbox read-path index (profiles.steam_id) the
    // list/count inbox queries filter on.
    for (const statement of splitSqlStatements(INBOX_INDEX_MIGRATION_SQL)) {
      await db.executeForTests(statement);
    }
    // 010 carries accounts.last_login_at (login-registry audit column).
    for (const statement of splitSqlStatements(
      ACCOUNTS_LAST_LOGIN_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    // 011 carries bot_heartbeat (bot-liveness bridge for the site gate).
    for (const statement of splitSqlStatements(BOT_HEARTBEAT_MIGRATION_SQL)) {
      await db.executeForTests(statement);
    }
    // 014 carries search_meta.friends_visibility (private-list flag).
    for (const statement of splitSqlStatements(
      FRIENDS_VISIBILITY_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    // 015 carries login_funnel_events (Steam sign-in instrumentation).
    for (const statement of splitSqlStatements(LOGIN_FUNNEL_MIGRATION_SQL)) {
      await db.executeForTests(statement);
    }
    // 016 carries login_popup_events (login-prompt popup instrumentation,
    // separate table — applied in filename order like production does).
    for (const statement of splitSqlStatements(LOGIN_POPUP_MIGRATION_SQL)) {
      await db.executeForTests(statement);
    }
    // A pre-upgrade row: 017 rebuilds the funnel table to widen the CHECK,
    // and production tables already hold click/completion rows — the
    // rebuild must carry them over. Asserted right here in beforeAll (the
    // per-test wipe below runs later, per test, so it can't cover this).
    await db.executeForTests(
      "INSERT INTO login_funnel_events (event, session_id, search_id, created_at) VALUES ('login_cta_clicked', 'legacy-session', NULL, '2026-01-01T00:00:00.000Z')",
    );
    // 017 widens the funnel CHECK with the mid-steps — applied exactly
    // like production upgrades it (015, then 016, then the rebuild), so a
    // row-dropping or syntax slip fails here, not on Turso.
    for (const statement of splitSqlStatements(
      LOGIN_FUNNEL_MID_STEPS_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    const legacy = await db.executeForTests(
      "SELECT event, session_id FROM login_funnel_events WHERE session_id = 'legacy-session'",
    );
    expect(legacy.rows).toEqual([
      { event: 'login_cta_clicked', session_id: 'legacy-session' },
    ]);
    // DROP TABLE drops the original indexes with it — both must exist on
    // the rebuilt table (the panel's intersection subqueries rely on the
    // (event, session_id) pair being index-assisted).
    const rebuiltIndexes = await db.executeForTests(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'login_funnel_events'",
    );
    expect(rebuiltIndexes.rows.map((row) => row.name).sort()).toEqual([
      'idx_login_funnel_event',
      'idx_login_funnel_session',
    ]);
    // AUTOINCREMENT continuity: the next id follows the carried-over
    // max(id) — a sequence reset would reuse ids against kept rows.
    const legacyId = Number(
      (
        await db.executeForTests(
          "SELECT id FROM login_funnel_events WHERE session_id = 'legacy-session'",
        )
      ).rows[0].id,
    );
    await db.executeForTests(
      "INSERT INTO login_funnel_events (event, session_id, search_id, created_at) VALUES ('login_cta_clicked', 'post-upgrade-session', NULL, '2026-02-01T00:00:00.000Z')",
    );
    const freshId = Number(
      (
        await db.executeForTests(
          "SELECT id FROM login_funnel_events WHERE session_id = 'post-upgrade-session'",
        )
      ).rows[0].id,
    );
    expect(freshId).toBe(legacyId + 1);
    // The widened CHECK still rejects unknown kinds.
    await expect(
      db.executeForTests(
        "INSERT INTO login_funnel_events (event, session_id, search_id, created_at) VALUES ('bogus', NULL, NULL, '2026-02-01T00:00:00.000Z')",
      ),
    ).rejects.toThrow();
    // 018 carries modal_events (SponsorMe / SupportMe / login-prompt
    // engagement) — last in filename order, like production applies it.
    for (const statement of splitSqlStatements(MODAL_EVENTS_MIGRATION_SQL)) {
      await db.executeForTests(statement);
    }
    // 019 carries the dashboard-stats read-path indexes (searches.searched_at,
    // friends.steam_id, games_snapshot.name). Additive only — queries run
    // identically without them — applied here so a syntax slip fails here,
    // not on Turso.
    for (const statement of splitSqlStatements(
      DASHBOARD_STATS_INDEXES_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    // 020 carries search_meta.searcher_steam_id (per-account history).
    // Nullable with an index — applied here for the same reason.
    for (const statement of splitSqlStatements(
      SEARCHER_STEAM_ID_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    // 021 carries accounts.history_only (reconnect-lane consent marker).
    // Plain ALTER with a backfilled default — applied here for the same
    // reason.
    for (const statement of splitSqlStatements(
      HISTORY_ONLY_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    for (const statement of splitSqlStatements(BAN_WATCH_MIGRATION_SQL)) {
      await db.executeForTests(statement);
    }
    for (const statement of splitSqlStatements(
      BAN_WATCH_SWEEP_INDEX_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    for (const statement of splitSqlStatements(
      PROFILES_STEAM_ID_INDEX_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    for (const statement of splitSqlStatements(
      BAN_WATCH_ALERT_STATE_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
    for (const statement of splitSqlStatements(
      PLAYER_CHEATER_VERDICTS_MIGRATION_SQL,
    )) {
      await db.executeForTests(statement);
    }
  });

  beforeEach(async () => {
    // Wipe the previous test's rows (cascades into every child table via FK).
    await db.executeForTests('DELETE FROM searches');
    // The stats memo outlives single calls by design — without this a
    // dashboard test would read the previous test's aggregates.
    db.clearDashboardStatsCache();
    // Watch tables have no FKs by design (events survive opt-out deletes),
    // so they need their own wipe.
    await db.executeForTests('DELETE FROM watch_events');
    await db.executeForTests('DELETE FROM watched_profiles');
    await db.executeForTests('DELETE FROM accounts');
    await db.executeForTests('DELETE FROM bot_heartbeat');
    // Funnel table is append-only with no FKs — own wipe like the watch set.
    await db.executeForTests('DELETE FROM login_funnel_events');
    // Popup table likewise (no FKs by design).
    await db.executeForTests('DELETE FROM login_popup_events');
    // Modal table likewise (no FKs by design).
    await db.executeForTests('DELETE FROM modal_events');
    await db.executeForTests('DELETE FROM ban_watch_reveals');
    await db.executeForTests('DELETE FROM ban_watch_subscriptions');
    await db.executeForTests('DELETE FROM ban_watch_targets');
    await db.executeForTests('DELETE FROM player_cheater_verdicts');
  });

  afterAll(async () => {
    await db.closeClientForTests();
    process.env.DATABASE_URL = originalEnv.DATABASE_URL;
    process.env.DATABASE_TOKEN = originalEnv.DATABASE_TOKEN;
  });

  it('recordSearch → getSearchRecords round-trips the full record', async () => {
    const record = await db.recordSearch({
      profile: {
        steamId: '76561198000000000',
        nickname: 'IntegrationTester',
        cityId: 2786,
      },
      friends: [
        {
          steamId: '76561198000000001',
          nickname: 'F1',
          mutualCount: 3,
          probability: 87.5,
          countryCode: 'US',
        },
      ],
      gamesSnapshot: [{ name: 'Counter-Strike 2', playtimeHours: 120.5 }],
      locationGuess: [
        {
          location: { cityName: 'Sao Paulo', countryCode: 'BR' },
          probability: 0.93,
        },
      ],
      isCSActive: true,
      requesterLocale: 'pt',
      requesterCountry: 'BR',
      requesterBrowserLanguage: 'pt-BR',
      device: 'desktop',
      durationMs: 500,
    });

    const [read] = await db.getSearchRecords();

    expect(read.id).toBe(record.id);
    expect(read.searchedAt).toBe(record.searchedAt);
    expect(read.profile).toEqual({
      steamId: '76561198000000000',
      steamUrl: null,
      nickname: 'IntegrationTester',
      gcName: null,
      countryCode: null,
      stateCode: null,
      cityId: '2786',
    });
    expect(read.isCSActive).toBe(true);
    expect(read.device).toBe('desktop');
    expect(read.durationMs).toBe(500);
    expect(read.requesterLocale).toBe('pt');
    expect(read.requesterCountry).toBe('BR');
    expect(read.requesterBrowserLanguage).toBe('pt-BR');
    expect(read.friends).toEqual([
      {
        steamId: '76561198000000001',
        nickname: 'F1',
        gcName: null,
        mutualCount: 3,
        probability: 87.5,
        countryCode: 'US',
      },
    ]);
    expect(read.gamesSnapshot).toEqual([
      { name: 'Counter-Strike 2', playtimeHours: 120.5 },
    ]);
    expect(read.locationGuess).toEqual([
      {
        location: { cityName: 'Sao Paulo', countryCode: 'BR' },
        probability: 0.93,
      },
    ]);
    expect(read.cheater).toBeNull();
    // Legacy input without the flag reads back NULL ("unknown").
    expect(read.friendsVisibility).toBeNull();
  });

  it('recordSearch → getSearchRecords round-trips friendsVisibility', async () => {
    await db.recordSearch({
      profile: { steamId: '76561198000000010' },
      friends: [],
      friendsVisibility: 'private',
    });
    await db.recordSearch({
      profile: { steamId: '76561198000000011' },
      friends: [],
      friendsVisibility: 'bogus' as unknown as 'private',
    });

    const records = await db.getSearchRecords();
    const bySteamId = new Map(records.map((r) => [r.profile.steamId, r]));
    expect(bySteamId.get('76561198000000010')?.friendsVisibility).toBe(
      'private',
    );
    // Unknown values degrade to NULL, never to a mislabeled bucket.
    expect(bySteamId.get('76561198000000011')?.friendsVisibility).toBeNull();
  });

  it('recordSearch stores the searcher id; anonymous rows read back null', async () => {
    // Attribution is atomic at INSERT (footprint subquery on accounts):
    // ...001 needs a live ACCOUNTS row to stick (created below). A
    // bot-swap wipes watches but keeps accounts — history survives it.
    await db.createAccount('76561198000000001');
    const mine = await db.recordSearch({
      profile: { steamId: '76561198000000020', nickname: 'Target' },
      friends: [],
      searcherSteamId: '76561198000000001',
    });
    await db.recordSearch({
      profile: { steamId: '76561198000000021' },
      friends: [],
    });
    await db.recordSearch({
      profile: { steamId: '76561198000000022' },
      friends: [],
      // Malformed identity degrades to anonymous, never stored corrupt.
      searcherSteamId: 'not-a-steam-id',
    });

    const records = await db.getSearchRecords();
    const bySteamId = new Map(records.map((r) => [r.profile.steamId, r]));
    expect(bySteamId.get('76561198000000020')?.searcherSteamId).toBe(
      '76561198000000001',
    );
    expect(mine.searcherSteamId).toBe('76561198000000001');
    expect(bySteamId.get('76561198000000021')?.searcherSteamId).toBeNull();
    expect(bySteamId.get('76561198000000022')?.searcherSteamId).toBeNull();
  });

  it('recordSearch stores NULL for a session id with no account row (no re-link)', async () => {
    // The atomic contract: a valid session id whose watch rows are gone
    // (opt-out with a surviving cookie) stores NULL in the SAME
    // transaction — no TOCTOU, no pre-check round-trip. The returned
    // record stays optimistic (carries the id); the stored row is what
    // the read path sees.
    const record = await db.recordSearch({
      profile: { steamId: '76561198000000060' },
      friends: [],
      searcherSteamId: '76561198000000061',
    });

    const records = await db.getSearchRecords();
    const bySteamId = new Map(records.map((r) => [r.profile.steamId, r]));
    expect(bySteamId.get('76561198000000060')?.searcherSteamId).toBeNull();
    expect(record.searcherSteamId).toBe('76561198000000061');
    // And it never surfaces in anyone's history.
    await expect(
      db.listSearcherSearches('76561198000000061', 20),
    ).resolves.toEqual({ entries: [], total: 0, nextCursor: null });
  });

  it('listSearcherSearches pages by cursor without skipping or repeating', async () => {
    const me = '76561198000000001';
    const other = '76561198000000002';
    // Attribution is atomic at INSERT (footprint subquery on accounts):
    // the searcher ids below need live ACCOUNTS rows or they store NULL.
    await db.createAccount(me);
    await db.createAccount(other);
    await db.recordSearch({
      profile: { steamId: '76561198000000030', nickname: 'First' },
      friends: [],
      searcherSteamId: me,
    });
    await db.recordSearch({
      profile: { steamId: '76561198000000031', nickname: 'Second' },
      friends: [],
      searcherSteamId: me,
    });
    await db.recordSearch({
      profile: { steamId: '76561198000000032', nickname: 'Third' },
      friends: [],
      searcherSteamId: me,
    });
    await db.recordSearch({
      profile: { steamId: '76561198000000033' },
      friends: [],
      searcherSteamId: other,
    });
    await db.recordSearch({
      profile: { steamId: '76561198000000034' },
      friends: [],
    });

    // Other viewers and anonymous rows never leak in. Order-independent
    // assertions: rapid inserts can share a millisecond (ORDER BY ties
    // broken by the random id suffix), so the test pins set semantics,
    // not sequence — plus the server-driven paging contract (opaque
    // bookmark, total on page one only, null bookmark exhausts).
    const first = await db.listSearcherSearches(me, 2);
    expect(first.entries).toHaveLength(2);
    expect(first.total).toBe(3);
    expect(first.nextCursor).not.toBeNull();

    const cursor = db.parseHistoryCursor(first.nextCursor);
    expect(cursor).not.toBeNull();
    const second = await db.listSearcherSearches(me, 2, cursor);
    expect(second.entries).toHaveLength(1);
    // Later pages skip the COUNT (the client reuses page one's total)
    // and the null bookmark proves exhaustion (no eternal load-more).
    expect(second.total).toBeNull();
    expect(second.nextCursor).toBeNull();

    const seen = [...first.entries, ...second.entries]
      .map((e) => e.steamId)
      .sort();
    expect(seen).toEqual([
      '76561198000000030',
      '76561198000000031',
      '76561198000000032',
    ]);

    const others = await db.listSearcherSearches(other, 20);
    expect(others.entries.map((e) => e.steamId)).toEqual([
      '76561198000000033',
    ]);
    expect(others.total).toBe(1);
  });

  it('purgeExpiredSearcherLinks de-attributes only searches older than the cutoff', async () => {
    const me = '76561198000000001';
    // Same atomic-attribution precondition as the paging test above.
    await db.createAccount(me);
    const oldSearch = await db.recordSearch({
      profile: { steamId: '76561198000000050' },
      friends: [],
      searcherSteamId: me,
    });
    await db.recordSearch({
      profile: { steamId: '76561198000000051' },
      friends: [],
      searcherSteamId: me,
    });
    // Age one row 13 months back (hand-edit: recordSearch always stamps
    // now). searched_at is toISOString at write, so the lexicographic
    // cutoff below orders correctly.
    await db.executeForTests(
      "UPDATE searches SET searched_at = '2025-09-01T00:00:00.000Z' WHERE id = ?",
      [oldSearch.id],
    );

    const purged = await db.purgeExpiredSearcherLinks(
      '2026-09-01T00:00:00.000Z',
    );
    expect(purged).toBe(1);

    // The old link is cut, the fresh one survives — and the searches
    // themselves stay visible to aggregates (only the attribution died).
    const page = await db.listSearcherSearches(me, 20);
    expect(page.entries.map((e) => e.steamId)).toEqual([
      '76561198000000051',
    ]);
    expect(page.total).toBe(1);
    expect(page.nextCursor).toBeNull();
  });

  it('attachCheaterProbability upserts on the real schema', async () => {
    const record = await db.recordSearch({
      profile: { steamId: '76561198000000000' },
      friends: [],
    });

    const attached = await db.attachCheaterProbability(record.id, {
      score: 72,
      bannedFriendsCount: 4,
      computedAt: '2026-09-05T00:00:00.000Z',
    });
    expect(attached).toBe(true);

    const [withCheater] = await db.getSearchRecords();
    expect(withCheater.cheater).toEqual({
      score: 72,
      bannedFriendsCount: 4,
      computedAt: '2026-09-05T00:00:00.000Z',
    });

    const reattached = await db.attachCheaterProbability(record.id, {
      score: 80,
      bannedFriendsCount: 2,
      computedAt: '2026-09-05T01:00:00.000Z',
    });
    expect(reattached).toBe(true);

    const [afterUpsert] = await db.getSearchRecords();
    expect(afterUpsert.cheater).toEqual({
      score: 80,
      bannedFriendsCount: 2,
      computedAt: '2026-09-05T01:00:00.000Z',
    });

    expect(
      await db.attachCheaterProbability('missing-search-id', {
        score: 1,
        bannedFriendsCount: null,
        computedAt: '2026-09-05T02:00:00.000Z',
      }),
    ).toBe(false);
  });

  it('ON DELETE CASCADE removes child rows from the real engine', async () => {
    const record = await db.recordSearch({
      profile: { steamId: '76561198000000000', nickname: 'CascadeMe' },
      friends: [{ steamId: '76561198000000001', nickname: 'F1' }],
      gamesSnapshot: [{ name: 'CS2', playtimeHours: 1 }],
      locationGuess: [
        { location: { cityName: 'X', countryCode: 'BR' }, probability: 0.5 },
      ],
      isCSActive: true,
    });
    await db.attachCheaterProbability(record.id, {
      score: 50,
      computedAt: '2026-09-05T00:00:00.000Z',
    });

    const childCount = async (table: string): Promise<number> => {
      const result = await db.executeForTests(
        `SELECT COUNT(*) AS n FROM ${table} WHERE search_id = ?`,
        [record.id],
      );
      return Number(result.rows[0].n);
    };

    for (const table of [
      'profiles',
      'search_meta',
      'friends',
      'games_snapshot',
      'location_guesses',
      'cheater_results',
    ]) {
      expect(await childCount(table)).toBeGreaterThan(0);
    }

    await db.executeForTests('DELETE FROM searches WHERE id = ?', [record.id]);

    for (const table of [
      'profiles',
      'search_meta',
      'friends',
      'games_snapshot',
      'location_guesses',
      'cheater_results',
    ]) {
      expect(await childCount(table)).toBe(0);
    }

    const remaining = await db.executeForTests(
      'SELECT COUNT(*) AS n FROM searches',
    );
    expect(Number(remaining.rows[0].n)).toBe(0);
  });

  describe('watch/outbox against real libSQL (Epic 1)', () => {
    const STEAM = '76561198000000001';

    it('runs the full watch lifecycle on real SQL', async () => {
      const created = await db.createWatchRequest(STEAM, 'pt');
      expect(created).toMatchObject({ steamId: STEAM, status: 'pending' });
      expect(await db.getWatchStatus(STEAM)).toBe('pending');

      // Duplicate request returns the same pending row, no second row.
      await db.createWatchRequest(STEAM, 'en');
      const count = await db.executeForTests(
        'SELECT COUNT(*) AS n FROM watched_profiles WHERE steam_id = ?',
        [STEAM],
      );
      expect(Number(count.rows[0].n)).toBe(1);

      // Click-to-activate gate: the lifecycle needs a confirmed account.
      await confirmProfileForTests(db, STEAM);
      expect(await db.activateWatch(STEAM)).toBe(true);
      expect(await db.getWatchStatus(STEAM)).toBe('active');

      const first = await db.enqueueEvent(STEAM, 'notify', 'search-9');
      expect(first.duplicate).toBe(false);
      const second = await db.enqueueEvent(STEAM, 'notify', 'search-9');
      expect(second).toEqual({ eventId: first.eventId, duplicate: true });

      const claimed = await db.claimNextQueuedEvents('notify', 10);
      expect(claimed).toHaveLength(1);
      expect(claimed[0]).toMatchObject({
        steamId: STEAM,
        kind: 'notify',
        status: 'claimed',
        searchId: 'search-9',
      });

      // Claimed rows are invisible to the next poller (no double delivery).
      await expect(db.claimNextQueuedEvents('notify', 10)).resolves.toEqual([]);

      expect(await db.markEventSent(claimed[0].id)).toBe(true);
      expect(await db.isWithinCooldown(STEAM, 24)).toBe(true);

      // Move the clock back 25h directly: outside a 24h window again.
      await db.executeForTests(
        "UPDATE watched_profiles SET last_notified_at = '2000-01-01T00:00:00.000Z' WHERE steam_id = ?",
        [STEAM],
      );
      expect(await db.isWithinCooldown(STEAM, 24)).toBe(false);
    });

    it('a duplicate markEventSent does not push the cooldown forward again', async () => {
      // Regression: the cooldown UPDATE used to match on id+kind alone, so
      // a second (idempotent-retry) markEventSent returned false yet still
      // bumped last_notified_at. It must be a pure no-op now.
      await db.createWatchRequest(STEAM);
      await db.enqueueEvent(STEAM, 'notify', 'search-double-send');
      const [claimed] = await db.claimNextQueuedEvents('notify', 10);

      expect(await db.markEventSent(claimed.id)).toBe(true);
      const afterFirst = await db.executeForTests(
        'SELECT last_notified_at AS n FROM watched_profiles WHERE steam_id = ?',
        [STEAM],
      );

      expect(await db.markEventSent(claimed.id)).toBe(false);
      const afterSecond = await db.executeForTests(
        'SELECT last_notified_at AS n FROM watched_profiles WHERE steam_id = ?',
        [STEAM],
      );
      expect(afterSecond.rows[0].n).toBe(afterFirst.rows[0].n);
    });

    it('markEventSent on a never-claimed event records no cooldown', async () => {
      await db.createWatchRequest(STEAM);
      await db.enqueueEvent(STEAM, 'notify', 'search-never-claimed');

      const pending = await db.executeForTests(
        'SELECT id FROM watch_events WHERE search_id = ?',
        ['search-never-claimed'],
      );
      const id = Number(pending.rows[0].id);

      // Still queued: nothing was sent, so the call fails AND the clock stays null.
      expect(await db.markEventSent(id)).toBe(false);
      expect(await db.isWithinCooldown(STEAM, 24)).toBe(false);
    });

    it('concurrent claims never deliver the same row twice', async () => {
      await db.createWatchRequest(STEAM);
      await db.enqueueEvent(STEAM, 'notify', 'search-c1');
      await db.enqueueEvent(STEAM, 'notify', 'search-c2');

      // Two pollers racing on real SQL: the atomic UPDATE...RETURNING gives
      // each row to exactly one winner (order between winners is unspecified).
      const [first, second] = await Promise.all([
        db.claimNextQueuedEvents('notify', 10),
        db.claimNextQueuedEvents('notify', 10),
      ]);
      const ids = [...first, ...second].map((e) => e.id).sort((a, b) => a - b);

      expect(ids).toHaveLength(2);
      expect(new Set(ids).size).toBe(2);
    });

    it('concurrent enqueues for the same search collapse to one row + duplicate', async () => {
      // Fires both enqueues without awaiting in between: on real SQL at
      // least the loser path (UNIQUE catch backstop, not just the
      // pre-check) gets exercised against a genuine constraint violation,
      // proving the catch recognizes the engine's real error shape.
      await db.createWatchRequest(STEAM);
      const [first, second] = await Promise.all([
        db.enqueueEvent(STEAM, 'notify', 'search-race-real'),
        db.enqueueEvent(STEAM, 'notify', 'search-race-real'),
      ]);

      const queued = [first, second].filter((r) => !r.duplicate);
      const dups = [first, second].filter((r) => r.duplicate);
      expect(queued).toHaveLength(1);
      expect(dups).toHaveLength(1);
      expect(dups[0].eventId).toBe(queued[0].eventId);

      const count = await db.executeForTests(
        'SELECT COUNT(*) AS n FROM watch_events WHERE search_id = ?',
        ['search-race-real'],
      );
      expect(Number(count.rows[0].n)).toBe(1);
    });

    it('concurrent invite enqueues collapse to one open row + duplicate', async () => {
      // Same shape as the notify race above, but for the invite lane: both
      // submissions fly without awaiting in between, so on real SQL the
      // partial-unique-index catch backstop (not just the pre-check) is
      // exercised against a genuine engine constraint violation.
      await db.createWatchRequest(STEAM);
      const [first, second] = await Promise.all([
        db.enqueueEvent(STEAM, 'invite'),
        db.enqueueEvent(STEAM, 'invite'),
      ]);

      const created = [first, second].filter((r) => !r.duplicate);
      const dups = [first, second].filter((r) => r.duplicate);
      expect(created).toHaveLength(1);
      expect(dups).toHaveLength(1);
      expect(dups[0].eventId).toBe(created[0].eventId);

      const count = await db.executeForTests(
        "SELECT COUNT(*) AS n FROM watch_events WHERE steam_id = ? AND kind = 'invite' AND status IN ('queued', 'claimed')",
        [STEAM],
      );
      expect(Number(count.rows[0].n)).toBe(1);
      expect(await db.hasOpenInviteEvent(STEAM)).toBe(true);
    });

    it('countInvitesSentSince counts only sent invites at/after the boundary', async () => {
      await db.createWatchRequest(STEAM);
      expect(await db.countInvitesSentSince('2000-01-01T00:00:00.000Z')).toBe(
        0,
      );

      const { eventId } = await db.enqueueEvent(STEAM, 'invite');
      const [claimed] = await db.claimNextQueuedEvents('invite', 10);
      expect(claimed.id).toBe(eventId);
      // Queued-but-unsent does not count.
      expect(await db.countInvitesSentSince('2000-01-01T00:00:00.000Z')).toBe(
        0,
      );

      expect(await db.markEventSent(claimed.id)).toBe(true);
      expect(await db.countInvitesSentSince('2000-01-01T00:00:00.000Z')).toBe(
        1,
      );
      // A boundary after the send excludes it (ISO comparison is exact).
      expect(await db.countInvitesSentSince('2999-01-01T00:00:00.000Z')).toBe(
        0,
      );

      // Dropped invites also set sent_at, but must NEVER burn the daily cap.
      const otherSteam = '76561198000000099';
      await db.createWatchRequest(otherSteam);
      await db.enqueueEvent(otherSteam, 'invite');
      const [droppedClaim] = await db.claimNextQueuedEvents('invite', 10);
      expect(await db.markEventDropped(droppedClaim.id)).toBe(true);
      expect(await db.countInvitesSentSince('2000-01-01T00:00:00.000Z')).toBe(
        1,
      );
    });

    it('collapses sequential duplicate invites while one is still open', async () => {
      await db.createWatchRequest(STEAM);

      const first = await db.enqueueEvent(STEAM, 'invite');
      expect(first.duplicate).toBe(false);

      // Same profile, invite still queued/claimed: no second row.
      const second = await db.enqueueEvent(STEAM, 'invite');
      expect(second).toEqual({ eventId: first.eventId, duplicate: true });

      const count = await db.executeForTests(
        "SELECT COUNT(*) AS n FROM watch_events WHERE steam_id = ? AND kind = 'invite'",
        [STEAM],
      );
      expect(Number(count.rows[0].n)).toBe(1);

      // ...but a repeated non-null search_id is still a duplicate.
      await db.enqueueEvent(STEAM, 'notify', 'search-dup');
      const dup = await db.enqueueEvent(STEAM, 'notify', 'search-dup');
      expect(dup.duplicate).toBe(true);
    });

    it('allows a new invite after the previous one settled', async () => {
      await db.createWatchRequest(STEAM);
      const { eventId } = await db.enqueueEvent(STEAM, 'invite');
      const [claimed] = await db.claimNextQueuedEvents('invite', 10);
      expect(claimed.id).toBe(eventId);
      expect(await db.markEventSent(claimed.id)).toBe(true);

      // Sent history does not block: a fresh invite goes through.
      const next = await db.enqueueEvent(STEAM, 'invite');
      expect(next.duplicate).toBe(false);
      expect(next.eventId).not.toBe(eventId);
    });

    it('hasOpenInviteEvent tracks the open lifecycle end to end', async () => {
      await db.createWatchRequest(STEAM);
      expect(await db.hasOpenInviteEvent(STEAM)).toBe(false);

      await db.enqueueEvent(STEAM, 'invite');
      expect(await db.hasOpenInviteEvent(STEAM)).toBe(true);

      const [claimed] = await db.claimNextQueuedEvents('invite', 10);
      // Claimed still counts as open (a worker owns it right now).
      expect(await db.hasOpenInviteEvent(STEAM)).toBe(true);

      expect(await db.markEventSent(claimed.id)).toBe(true);
      expect(await db.hasOpenInviteEvent(STEAM)).toBe(false);
    });

    it('requeues orphaned claims and leaves fresh ones alone', async () => {
      await db.createWatchRequest(STEAM);
      const { eventId } = await db.enqueueEvent(STEAM, 'invite');
      const [claimed] = await db.claimNextQueuedEvents('invite', 10);

      // Age this claim past the window directly (a real crash leaves it here).
      await db.executeForTests(
        "UPDATE watch_events SET claimed_at = '2000-01-01T00:00:00.000Z' WHERE id = ?",
        [claimed.id],
      );
      expect(eventId).toBe(claimed.id);

      expect(await db.resetStaleClaims(30)).toBe(1);
      const reclaimed = await db.claimNextQueuedEvents('invite', 10);
      expect(reclaimed).toHaveLength(1);

      // A freshly claimed row is NOT stale.
      expect(await db.resetStaleClaims(30)).toBe(0);
    });

    it('opt-out deletes the profile row but keeps the event log (no FK)', async () => {
      await db.createWatchRequest(STEAM);
      await db.enqueueEvent(STEAM, 'invite');

      expect(await db.deactivateWatch(STEAM)).toBe(true);
      expect(await db.getWatchStatus(STEAM)).toBeNull();
      expect(await db.deactivateWatch(STEAM)).toBe(false);

      const events = await db.executeForTests(
        'SELECT COUNT(*) AS n FROM watch_events WHERE steam_id = ?',
        [STEAM],
      );
      expect(Number(events.rows[0].n)).toBe(1);
    });

    it('re-applying 002 is a safe no-op (IF NOT EXISTS idempotency)', async () => {
      for (const statement of splitSqlStatements(WATCH_MIGRATION_SQL)) {
        await db.executeForTests(statement);
      }

      // ...and the tables still work afterwards.
      await db.createWatchRequest(STEAM);
      expect(await db.getWatchStatus(STEAM)).toBe('pending');
    });

    it('listWatchedProfiles round-trips rows oldest-first, with and without filter', async () => {
      await db.createWatchRequest('76561198000000001', 'en');
      await db.createWatchRequest('76561198000000002', 'pt');
      await confirmProfileForTests(db, '76561198000000002');
      await db.activateWatch('76561198000000002');

      const all = await db.listWatchedProfiles();
      expect(all.map((w) => w.steamId)).toEqual([
        '76561198000000001',
        '76561198000000002',
      ]);

      const active = await db.listWatchedProfiles('active');
      expect(active.map((w) => w.steamId)).toEqual(['76561198000000002']);

      const pending = await db.listWatchedProfiles('pending');
      expect(pending.map((w) => w.steamId)).toEqual(['76561198000000001']);
    });

    it('getWatchedProfile + refreshWatchRequest round-trip on real SQL', async () => {
      expect(await db.getWatchedProfile(STEAM)).toBeNull();

      await db.createWatchRequest(STEAM, 'en');
      await expect(db.getWatchedProfile(STEAM)).resolves.toMatchObject({
        steamId: STEAM,
        status: 'pending',
        locale: 'en',
      });

      // Backdate the request, refresh, and confirm the clock moved.
      await db.executeForTests(
        "UPDATE watched_profiles SET requested_at = '2000-01-01T00:00:00.000Z' WHERE steam_id = ?",
        [STEAM],
      );
      expect(await db.refreshWatchRequest(STEAM)).toBe(true);
      const refreshed = await db.getWatchedProfile(STEAM);
      expect(refreshed).not.toBeNull();
      expect(Date.parse(refreshed!.requestedAt)).toBeGreaterThan(
        Date.parse('2020-01-01T00:00:00.000Z'),
      );

      // Active rows and missing rows do not move.
      await confirmProfileForTests(db, STEAM);
      await db.activateWatch(STEAM);
      expect(await db.refreshWatchRequest(STEAM)).toBe(false);
      expect(await db.refreshWatchRequest('76561198000000009')).toBe(false);
    });

    it('refreshWatchRequest overwrites locale when valid, keeps it otherwise', async () => {
      await db.createWatchRequest(STEAM, 'en');

      expect(await db.refreshWatchRequest(STEAM, 'pt')).toBe(true);
      await expect(db.getWatchedProfile(STEAM)).resolves.toMatchObject({
        locale: 'pt',
      });

      expect(await db.refreshWatchRequest(STEAM, 'xx!!')).toBe(true);
      await expect(db.getWatchedProfile(STEAM)).resolves.toMatchObject({
        locale: 'pt',
      });

      expect(await db.refreshWatchRequest(STEAM)).toBe(true);
      await expect(db.getWatchedProfile(STEAM)).resolves.toMatchObject({
        locale: 'pt',
      });
    });

    it('recordEventAttempt counts up, requeues, then drops at the cap', async () => {
      await db.createWatchRequest(STEAM);
      const { eventId } = await db.enqueueEvent(STEAM, 'invite');
      const [claimed] = await db.claimNextQueuedEvents('invite', 10);
      expect(eventId).toBe(claimed.id);

      expect(await db.recordEventAttempt(claimed.id, 3)).toBe('requeued');
      // Requeued rows are pollable again...
      const [reclaimed] = await db.claimNextQueuedEvents('invite', 10);
      expect(reclaimed.id).toBe(claimed.id);

      expect(await db.recordEventAttempt(claimed.id, 3)).toBe('requeued');
      const [reclaimed2] = await db.claimNextQueuedEvents('invite', 10);
      expect(await db.recordEventAttempt(reclaimed2.id, 3)).toBe('dropped');

      // Settled rows are invisible to further attempts.
      expect(await db.recordEventAttempt(claimed.id, 3)).toBeNull();

      await expect(db.recordEventAttempt(claimed.id, 0)).rejects.toThrow(
        /positive/,
      );
    });
  });

  describe('WB-12 notify hook end to end (real SQL, real DAL)', () => {
    const STEAM = '76561198000000000';
    // The hook module talks to the SAME memoized client (no module reset
    // in this file), so these tests prove the full gate chain — status,
    // cooldown, idempotence — against a genuine engine, not mocks.
    const { enqueueWatchNotification } = require('./watchNotify') as {
      enqueueWatchNotification: (
        steamId: string,
        searchId: string,
        logger?: { error: (message: string) => void },
      ) => Promise<{
        enqueued: boolean;
        reason?: string;
        eventId?: number | null;
      }>;
    };
    const silentLogger = { error: jest.fn() };

    const notifyCount = async (): Promise<number> => {
      const rows = await db.executeForTests(
        "SELECT COUNT(*) AS n FROM watch_events WHERE steam_id = ? AND kind = 'notify'",
        [STEAM],
      );
      return Number(rows.rows[0].n);
    };

    it('enqueues one notify for an active watch outside cooldown', async () => {
      await db.createWatchRequest(STEAM);
      await confirmProfileForTests(db, STEAM);
      await db.activateWatch(STEAM);

      const result = await enqueueWatchNotification(
        STEAM,
        'hook-search-1',
        silentLogger,
      );

      expect(result.enqueued).toBe(true);
      expect(await notifyCount()).toBe(1);
      expect(silentLogger.error).not.toHaveBeenCalled();
    });

    it('collapses a repeated search_id into duplicate (single row)', async () => {
      await db.createWatchRequest(STEAM);
      await confirmProfileForTests(db, STEAM);
      await db.activateWatch(STEAM);

      const first = await enqueueWatchNotification(
        STEAM,
        'hook-search-dup',
        silentLogger,
      );
      const second = await enqueueWatchNotification(
        STEAM,
        'hook-search-dup',
        silentLogger,
      );

      expect(first.enqueued).toBe(true);
      expect(second).toEqual({ enqueued: false, reason: 'duplicate' });
      expect(await notifyCount()).toBe(1);
    });

    it('blocks a new search once the cooldown clock advanced (after a send)', async () => {
      await db.createWatchRequest(STEAM);
      await confirmProfileForTests(db, STEAM);
      await db.activateWatch(STEAM);

      await enqueueWatchNotification(STEAM, 'hook-search-sent', silentLogger);
      const [claimed] = await db.claimNextQueuedEvents('notify', 10);
      expect(await db.markEventSent(claimed.id)).toBe(true);
      expect(await db.isWithinCooldown(STEAM, 24)).toBe(true);

      const blocked = await enqueueWatchNotification(
        STEAM,
        'hook-search-after-send',
        silentLogger,
      );

      expect(blocked).toEqual({ enqueued: false, reason: 'cooldown' });
      expect(await notifyCount()).toBe(1);
    });

    it('enqueues nothing for pending or unknown watches', async () => {
      await db.createWatchRequest(STEAM);

      await expect(
        enqueueWatchNotification(STEAM, 'hook-search-pending', silentLogger),
      ).resolves.toEqual({ enqueued: false, reason: 'not-active' });
      await expect(
        enqueueWatchNotification(
          '76561198000000009',
          'hook-search-unknown',
          silentLogger,
        ),
      ).resolves.toEqual({ enqueued: false, reason: 'not-active' });
      expect(await notifyCount()).toBe(0);
    });
  });

  describe('listProfileSearches inbox read (real SQL)', () => {
    const STEAM = '76561198000000000';

    const insertSearch = async (id: string, steamId: string, at: string) => {
      await db.executeForTests(
        'INSERT INTO searches (id, searched_at) VALUES (?, ?)',
        [id, at],
      );
      await db.executeForTests(
        'INSERT INTO profiles (search_id, steam_id) VALUES (?, ?)',
        [id, steamId],
      );
    };

    it('009 migration created the profiles(steam_id) inbox index', async () => {
      const found = await db.executeForTests(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_profiles_steam_id'",
      );
      expect(found.rows).toHaveLength(1);
    });

    it('returns every recorded search, newest first, honoring the limit', async () => {
      await db.createWatchRequest(STEAM);
      await confirmProfileForTests(db, STEAM);
      await db.activateWatch(STEAM);

      // Two recorded searches for the watched profile — no notify events
      // at all: the inbox must list them anyway (no cooldown gate here).
      await insertSearch('inbox-search-1', STEAM, '2000-01-01T00:00:00.000Z');
      await insertSearch('inbox-search-2', STEAM, '2026-06-02T00:00:00.000Z');

      const all = await db.listProfileSearches(STEAM);
      expect(all).toEqual([
        {
          searchId: 'inbox-search-2',
          searchedAt: '2026-06-02T00:00:00.000Z',
          cheaterChecked: false,
          requesterCountry: null,
        },
        {
          searchId: 'inbox-search-1',
          searchedAt: '2000-01-01T00:00:00.000Z',
          cheaterChecked: false,
          requesterCountry: null,
        },
      ]);

      // Limit truncates.
      const one = await db.listProfileSearches(STEAM, 1);
      expect(one).toEqual([
        {
          searchId: 'inbox-search-2',
          searchedAt: '2026-06-02T00:00:00.000Z',
          cheaterChecked: false,
          requesterCountry: null,
        },
      ]);
    });

    it('lists cooldown-suppressed views anyway: late search still lists', async () => {
      await db.createWatchRequest(STEAM);
      await confirmProfileForTests(db, STEAM);
      await db.activateWatch(STEAM);

      // First search delivered by the bot; the second lands inside the
      // bot's 24h cooldown (suppressed from chat) — yet the inbox lists
      // BOTH. This is the whole point of the split.
      await insertSearch(
        'inbox-delivered',
        STEAM,
        '2026-06-01T00:00:00.000Z',
      );
      await insertSearch(
        'inbox-suppressed',
        STEAM,
        '2026-06-01T12:00:00.000Z',
      );
      await db.enqueueEvent(STEAM, 'notify', 'inbox-delivered');
      const [claimed] = await db.claimNextQueuedEvents('notify', 10);
      expect(await db.markEventSent(claimed.id)).toBe(true);
      // Pin the profile clock as if the hook had just delivered: the bot
      // would suppress the second view from chat (24h), yet the inbox
      // lists it anyway. This is the whole point of the split. Relative
      // clock (not a pinned date): a fixed 2026 stamp would age out of
      // the window and flip this test red on its own.
      await db.executeForTests(
        'UPDATE watched_profiles SET last_notified_at = ? WHERE steam_id = ?',
        [new Date(Date.now() - 3600000).toISOString(), STEAM],
      );
      await expect(db.isWithinCooldown(STEAM, 24)).resolves.toBe(true);

      const all = await db.listProfileSearches(STEAM);
      expect(all.map((row) => row.searchId)).toEqual([
        'inbox-suppressed',
        'inbox-delivered',
      ]);
    });

    it('joins the cheater flag (real tables)', async () => {
      await db.createWatchRequest(STEAM);
      await confirmProfileForTests(db, STEAM);
      await db.activateWatch(STEAM);

      // Real recorded search for the watched profile, cheater report opened.
      await insertSearch('inbox-real-search', STEAM, '2026-06-03T12:00:00.000Z');
      await db.executeForTests(
        'INSERT INTO cheater_results (search_id, score, computed_at) VALUES (?, ?, ?)',
        ['inbox-real-search', 0.42, '2026-06-03T12:01:00.000Z'],
      );

      const all = await db.listProfileSearches(STEAM);
      expect(all).toEqual([
        {
          searchId: 'inbox-real-search',
          searchedAt: '2026-06-03T12:00:00.000Z',
          cheaterChecked: true,
          requesterCountry: null,
        },
      ]);
    });

    it('plumbs the searcher country from search_meta (null without it)', async () => {
      await db.createWatchRequest(STEAM);
      await confirmProfileForTests(db, STEAM);
      await db.activateWatch(STEAM);

      await insertSearch('inbox-br', STEAM, '2026-06-04T00:00:00.000Z');
      await insertSearch('inbox-nometa', STEAM, '2026-06-05T00:00:00.000Z');
      await insertSearch('inbox-junk', STEAM, '2026-06-03T00:00:00.000Z');
      await db.executeForTests(
        'INSERT INTO search_meta (search_id, requester_locale, requester_country, requester_browser_language, device) VALUES (?, NULL, ?, NULL, NULL)',
        ['inbox-br', 'br'],
      );
      await db.executeForTests(
        'INSERT INTO search_meta (search_id, requester_locale, requester_country, requester_browser_language, device) VALUES (?, NULL, ?, NULL, NULL)',
        ['inbox-junk', 'XXL'],
      );

      const all = await db.listProfileSearches(STEAM);
      expect(all).toEqual([
        {
          searchId: 'inbox-nometa',
          searchedAt: '2026-06-05T00:00:00.000Z',
          cheaterChecked: false,
          requesterCountry: null,
        },
        {
          searchId: 'inbox-br',
          searchedAt: '2026-06-04T00:00:00.000Z',
          cheaterChecked: false,
          requesterCountry: 'BR',
        },
        {
          searchId: 'inbox-junk',
          searchedAt: '2026-06-03T00:00:00.000Z',
          cheaterChecked: false,
          requesterCountry: null,
        },
      ]);
    });

    it('excludes pre-watch searches: stranger lookups from before the opt-in never list', async () => {
      await db.createWatchRequest(STEAM);
      await confirmProfileForTests(db, STEAM);
      await db.activateWatch(STEAM);
      // Pin the watch lifecycle: requested June 1, activated June 2.
      await db.executeForTests(
        'UPDATE watched_profiles SET requested_at = ?, activated_at = ? WHERE steam_id = ?',
        ['2026-06-01T00:00:00.000Z', '2026-06-02T00:00:00.000Z', STEAM],
      );

      // A stranger looked this profile up in May — before the watch
      // existed. Two more lookups landed after activation.
      await insertSearch('pre-watch-stranger', STEAM, '2026-05-15T00:00:00.000Z');
      await insertSearch('post-watch-1', STEAM, '2026-06-03T00:00:00.000Z');
      await insertSearch('post-watch-2', STEAM, '2026-06-04T00:00:00.000Z');

      const watched = await db.getWatchedProfile(STEAM);
      const floor = watched?.activatedAt ?? watched?.requestedAt ?? null;
      expect(floor).toBe('2026-06-02T00:00:00.000Z');

      const all = await db.listProfileSearches(STEAM, 25, floor);
      expect(all.map((row) => row.searchId)).toEqual([
        'post-watch-2',
        'post-watch-1',
      ]);
      await expect(db.countSearchesSince(STEAM, null, floor)).resolves.toBe(2);
      await expect(
        db.countSearchesInMonth(STEAM, Date.UTC(2026, 5, 20), floor),
      ).resolves.toBe(2);
    });

    it('countSearchesInMonth counts profile searches in the UTC month', async () => {
      // Two June searches for STEAM, one May search (outside the window),
      // one June search for another profile (another owner).
      await insertSearch('m-june-1', STEAM, '2026-06-03T12:00:00.000Z');
      await insertSearch('m-june-2', STEAM, '2026-06-20T12:00:00.000Z');
      await insertSearch('m-may', STEAM, '2026-05-31T23:59:59.000Z');
      await insertSearch(
        'm-other',
        '76561198000000009',
        '2026-06-10T12:00:00.000Z',
      );

      // Pinned mid-June: the May row and the other profile stay out.
      await expect(
        db.countSearchesInMonth(STEAM, Date.UTC(2026, 5, 15)),
      ).resolves.toBe(2);
    });

    it('returns [] for profiles with no recorded searches', async () => {
      await db.createWatchRequest(STEAM);
      await expect(db.listProfileSearches(STEAM)).resolves.toEqual([]);
      await expect(
        db.listProfileSearches('76561198000000009'),
      ).resolves.toEqual([]);
    });

    it('counts searches past a watermark (backlog beyond the window)', async () => {
      await db.createWatchRequest(STEAM);
      await confirmProfileForTests(db, STEAM);
      await db.activateWatch(STEAM);

      // 25 recorded searches: the read window (limit 20) cannot see them
      // all, but the count must stay exact for the badge. One insert per
      // second — no shared-millisecond ties on strict >.
      for (let i = 0; i < 25; i += 1) {
        const stamped = `2026-06-01T00:00:${String(i).padStart(2, '0')}.000Z`;
        // eslint-disable-next-line no-await-in-loop
        await insertSearch(`ct-${i}`, STEAM, stamped);
      }
      const searchedAts: string[] = [];
      const listed = await db.listProfileSearches(STEAM, 25);
      listed.forEach((row) => searchedAts.push(row.searchedAt));

      expect(await db.countSearchesSince(STEAM, null)).toBe(25);
      expect(await db.countSearchesSince(STEAM)).toBe(25);
      const watermark = [...searchedAts].sort().reverse()[0];
      expect(await db.countSearchesSince(STEAM, watermark)).toBe(0);

      const window = await db.listProfileSearches(STEAM, 20);
      expect(window).toHaveLength(20);
      // searchedAts sorted ascending: the 5 oldest sit below the window,
      // yet the count past the 5th timestamp still sees the exact visible
      // suffix — count and window agree by construction.
      const ascending = [...searchedAts].sort();
      expect(await db.countSearchesSince(STEAM, ascending[4])).toBe(20);
    });
  });

  describe('watch accounts + confirmation tokens against real libSQL', () => {
    const STEAM = '76561198000000001';
    const hashFor = (token: string) => db.hashConfirmToken(token);
    const future = '2999-01-01T00:00:00.000Z';
    const past = '2000-01-01T00:00:00.000Z';

    describe('recordLogin (single-state login registry, real SQL)', () => {
      const OTHER = '76561198000000002';

      it('inserts on first login (created_at pinned) and refreshes last_login_at on re-login', async () => {
        const first = await db.recordLogin(STEAM, 'pt');
        expect(first).toMatchObject({ steamId: STEAM, locale: 'pt' });
        expect(first.createdAt).toBe(first.lastLoginAt);
        // created_at is pinned, never reset.
        const firstCreatedAt = first.createdAt;

        const second = await db.recordLogin(STEAM, 'en');
        expect(second.createdAt).toBe(firstCreatedAt);
        expect(second.lastLoginAt).not.toBeNull();
        // A real re-login later must move the clock forward; pin by
        // injecting a distinct write would need SQL — assert ordering only.
        expect(second.locale).toBe('en');

        // The audit answer: one row, latest login visible.
        const row = await db.getAccount(STEAM);
        expect(row?.createdAt).toBe(firstCreatedAt);
        expect(row?.lastLoginAt).toBe(second.lastLoginAt);
      });

      it('keeps distinct rows per steamId (each login audited separately)', async () => {
        await db.recordLogin(STEAM, 'pt');
        const other = await db.recordLogin(OTHER, 'es');
        expect(other.steamId).toBe(OTHER);
        expect(await db.getAccount(OTHER)).toMatchObject({ steamId: OTHER });

        const rows = await db.executeForTests(
          'SELECT COUNT(*) AS n FROM accounts',
        );
        expect(Number(rows.rows[0].n)).toBe(2);
      });

      it('COALESCE keeps an existing locale when the new one is absent', async () => {
        await db.recordLogin(STEAM, 'de');
        const relogin = await db.recordLogin(STEAM, null);
        expect(relogin.locale).toBe('de');
      });

      it('validates the steamId before touching the client', async () => {
        await expect(db.recordLogin('short')).rejects.toThrow(/17 digits/);
      });
    });

    describe('ensureActiveWatch (single-state active watch, real SQL)', () => {
      it('inserts fresh profiles directly as active and reports activated', async () => {
        const { profile, activated } = await db.ensureActiveWatch(STEAM, 'pt');
        expect(profile).toMatchObject({
          steamId: STEAM,
          status: 'active',
          locale: 'pt',
          activatedAt: profile!.requestedAt,
        });
        expect(activated).toBe(true);
        await expect(db.getWatchStatus(STEAM)).resolves.toBe('active');
      });

      it('re-login on an active row is idempotent (activated=false, no flip)', async () => {
        await db.ensureActiveWatch(STEAM, 'pt');
        const second = await db.ensureActiveWatch(STEAM, 'en');
        expect(second.activated).toBe(false);
        expect(second.profile!.status).toBe('active');
        // Locale refresh still applies on re-login.
        expect(second.profile!.locale).toBe('en');
      });

      it('flips legacy pending rows to active (grandfathered consent + proven friendship)', async () => {
        await db.createWatchRequest(STEAM, 'es');
        expect(await db.getWatchStatus(STEAM)).toBe('pending');

        const { activated, profile } = await db.ensureActiveWatch(STEAM, 'pt');
        expect(activated).toBe(true);
        expect(profile!.status).toBe('active');
        expect(await db.getWatchStatus(STEAM)).toBe('active');
      });

      it('leaves pending rows with an UNCONFIRMED account (link click owns them)', async () => {
        await db.createWatchRequest(STEAM, 'es');
        await db.createAccount(STEAM, 'es');
        expect(await db.getWatchStatus(STEAM)).toBe('pending');

        const { activated, profile } = await db.ensureActiveWatch(STEAM, 'pt');
        expect(activated).toBe(false);
        expect(profile!.status).toBe('pending');
        expect(await db.getWatchStatus(STEAM)).toBe('pending');
      });

      it('skips the fresh insert for history-only accounts (reconnect consent is history-only)', async () => {
        // Reconnect lane anchor: a plain later login must not silently
        // start notifying — no watch row may exist afterwards, no
        // activation reported, and the anchor itself is untouched.
        await db.createAccount(STEAM, 'es', true);

        const { activated, profile } = await db.ensureActiveWatch(STEAM, 'pt');
        expect(activated).toBe(false);
        expect(profile).toBeNull();
        expect(await db.getWatchStatus(STEAM)).toBeNull();
      });

      it('inserts fresh for full-consent accounts even after a history-only row is gone', async () => {
        // Opt-out cycle (both rows go) followed by a fresh login: the new
        // anchor carries no marker, so the fresh lane activates normally.
        await db.createAccount(STEAM, 'es', true);
        await db.removeWatchAndAccount(STEAM);
        await db.createAccount(STEAM, 'es');

        const { activated, profile } = await db.ensureActiveWatch(STEAM, 'pt');
        expect(activated).toBe(true);
        expect(profile!.status).toBe('active');
        expect(await db.getWatchStatus(STEAM)).toBe('active');
      });

      it('confirm click clears the marker so a later swap return re-arms (no silent loss)', async () => {
        // Start lane on a reconnect anchor (history_only=1, unconfirmed):
        // the click is explicit full consent — the marker must not
        // outlive it, or a later bot-swap (deactivateWatch preserves the
        // account) plus return-login would hit the fresh skip and
        // silently drop notifications against the swap promise.
        await db.createAccount(STEAM, 'es', true);
        const token = 'ef'.repeat(32);
        expect(
          await db.issueConfirmToken(
            STEAM,
            db.hashConfirmToken(token),
            new Date(Date.now() + 3600000).toISOString(),
          ),
        ).toBe(true);
        expect(await db.consumeConfirmToken(db.hashConfirmToken(token))).toBe(
          STEAM,
        );
        const flag = await db.executeForTests(
          'SELECT history_only FROM accounts WHERE steam_id = ?',
          [STEAM],
        );
        expect(Number(flag.rows[0].history_only)).toBe(0);

        // Swap: watch row dropped, account (now full-consent) kept.
        await db.createWatchRequest(STEAM, 'es');
        await db.deactivateWatch(STEAM);
        const { activated, profile } = await db.ensureActiveWatch(STEAM, 'pt');
        expect(activated).toBe(true);
        expect(profile!.status).toBe('active');
      });

      it('flips pending rows once the account confirms (click happened first)', async () => {
        await db.createWatchRequest(STEAM, 'es');
        await db.createAccount(STEAM, 'es');
        const token = 'cd'.repeat(32);
        expect(
          await db.issueConfirmToken(
            STEAM,
            db.hashConfirmToken(token),
            new Date(Date.now() + 3600000).toISOString(),
          ),
        ).toBe(true);
        expect(await db.consumeConfirmToken(db.hashConfirmToken(token))).toBe(
          STEAM,
        );

        const { activated, profile } = await db.ensureActiveWatch(STEAM, 'pt');
        expect(activated).toBe(true);
        expect(profile!.status).toBe('active');
        expect(await db.getWatchStatus(STEAM)).toBe('active');
      });

      it('concurrent first-calls converge on ONE activated=true and one active row', async () => {
        const results = await Promise.all([
          db.ensureActiveWatch(STEAM, 'pt'),
          db.ensureActiveWatch(STEAM, 'pt'),
        ]);
        const activations = results.filter((r) => r.activated).length;
        expect(activations).toBe(1);
        const rows = await db.executeForTests(
          'SELECT COUNT(*) AS n FROM watched_profiles WHERE steam_id = ?',
          [STEAM],
        );
        expect(Number(rows.rows[0].n)).toBe(1);
      });

      it('validates the steamId before touching the client', async () => {
        await expect(db.ensureActiveWatch('short')).rejects.toThrow(
          /17 digits/,
        );
      });
    });

    it('createAccount inserts unconfirmed and getAccount round-trips it', async () => {
      expect(await db.getAccount(STEAM)).toBeNull();

      const created = await db.createAccount(STEAM, 'pt');
      expect(created).toMatchObject({
        steamId: STEAM,
        confirmedAt: null,
        confirmTokenHash: null,
        locale: 'pt',
      });

      await expect(db.getAccount(STEAM)).resolves.toMatchObject({
        steamId: STEAM,
        confirmedAt: null,
      });
    });

    it('re-signup never resets confirmation state', async () => {
      await db.createAccount(STEAM, 'en');
      await db.issueConfirmToken(STEAM, hashFor('t1'), future);
      expect(await db.consumeConfirmToken(hashFor('t1'))).toBe(STEAM);

      const again = await db.createAccount(STEAM, 'pt');
      expect(again.confirmedAt).not.toBeNull();
    });

    it('issue arms a token; consume flips exactly once (double-click safe)', async () => {
      await db.createAccount(STEAM);
      expect(await db.issueConfirmToken(STEAM, hashFor('t2'), future)).toBe(true);

      const profile = await db.getAccount(STEAM);
      expect(profile?.confirmTokenHash).toBe(hashFor('t2'));

      // Concurrent double-click: exactly one winner, no error, no double
      // confirmation — the single UPDATE...RETURNING decides atomically.
      const [first, second] = await Promise.all([
        db.consumeConfirmToken(hashFor('t2')),
        db.consumeConfirmToken(hashFor('t2')),
      ]);
      const winners = [first, second].filter((v) => v !== null);
      expect(winners).toEqual([STEAM]);

      // Consumed means consumed: replay finds nothing.
      await expect(db.consumeConfirmToken(hashFor('t2'))).resolves.toBeNull();
      const settled = await db.getAccount(STEAM);
      expect(settled?.confirmedAt).not.toBeNull();
      expect(settled?.confirmTokenHash).toBeNull();
    });

    it('rejects expired tokens, unknown hashes, and missing rows', async () => {
      await db.createAccount(STEAM);
      await db.issueConfirmToken(STEAM, hashFor('old'), past);

      await expect(db.consumeConfirmToken(hashFor('old'))).resolves.toBeNull();
      await expect(db.consumeConfirmToken(hashFor('never'))).resolves.toBeNull();
      expect(await db.issueConfirmToken('76561198000000009', hashFor('x'), future)).toBe(
        false,
      );
      await expect(db.consumeConfirmToken('not-hex')).rejects.toThrow(
        /confirm token hash/,
      );
    });

    it('opt-out deletes watch AND account rows in one call (history links preserved)', async () => {
      await db.createAccount(STEAM, 'pt');
      await db.createWatchRequest(STEAM, 'pt');
      await db.issueConfirmToken(STEAM, hashFor('gone'), future);
      await db.recordSearch({
        profile: { steamId: '76561198000000040' },
        friends: [],
        searcherSteamId: STEAM,
      });

      await expect(
        db.removeWatchAndAccount(STEAM),
      ).resolves.toEqual({ accountDeleted: true, watchDeleted: true });

      await expect(db.getAccount(STEAM)).resolves.toBeNull();
      await expect(db.getWatchStatus(STEAM)).resolves.toBeNull();
      // Product decision: unfriending HIDES history (the footprint gate
      // stops showing it) but preserves the links — they resurface with
      // new searches on re-add. Only the explicit Clear and the TTL
      // purge cut links. Server-side, this is the exact cycle the
      // history route reads: getAccount null = attributing:false (the
      // modal hides + pauses), while listSearcherSearches still owns
      // the rows.
      const page = await db.listSearcherSearches(STEAM, 20);
      expect(page.entries.map((e) => e.steamId)).toEqual([
        '76561198000000040',
      ]);
      expect(page.total).toBe(1);

      // And the next signup starts over unconfirmed (fresh consent).
      const again = await db.createAccount(STEAM, 'pt');
      expect(again.confirmedAt).toBeNull();
      expect(again.confirmTokenHash).toBeNull();
      // Footprint restored (= attributing:true again) and the SAME
      // rows are still there — re-add resumes exactly where it paused,
      // never resurrects from a wipe.
      await expect(db.getAccount(STEAM)).resolves.not.toBeNull();
      const resumed = await db.listSearcherSearches(STEAM, 20);
      expect(resumed.entries.map((e) => e.steamId)).toEqual([
        '76561198000000040',
      ]);
    });

    it('re-issue overwrites the pending token (old links die)', async () => {
      await db.createAccount(STEAM);
      await db.issueConfirmToken(STEAM, hashFor('v1'), future);
      await db.issueConfirmToken(STEAM, hashFor('v2'), future);

      await expect(db.consumeConfirmToken(hashFor('v1'))).resolves.toBeNull();
      await expect(db.consumeConfirmToken(hashFor('v2'))).resolves.toBe(STEAM);
    });

    it('refuses a second account sharing one token hash (006 unique index)', async () => {
      // Defense in depth against a broken RNG issuing the same token
      // twice: two accounts must never match one consume.
      await db.createAccount(STEAM);
      await db.createAccount('76561198000000009');
      await db.issueConfirmToken(STEAM, hashFor('shared'), future);

      await expect(
        db.executeForTests(
          `UPDATE accounts SET confirm_token_hash = ?, confirm_expires_at = ?
           WHERE steam_id = ?`,
          [hashFor('shared'), future, '76561198000000009'],
        ),
      ).rejects.toThrow(/UNIQUE constraint failed/i);
    });

    it('lets many accounts sit tokenless (NULLs never collide)', async () => {
      await db.createAccount(STEAM);
      await db.createAccount('76561198000000009');

      await expect(db.getAccount(STEAM)).resolves.toMatchObject({
        confirmTokenHash: null,
      });
      await expect(db.getAccount('76561198000000009')).resolves.toMatchObject(
        { confirmTokenHash: null },
      );
    });

    describe('click-to-activate gate + expiry notice (real SQL)', () => {
      it('activateWatch refuses unconfirmed pending watches, flips confirmed ones', async () => {
        await db.createAccount(STEAM);
        await db.createWatchRequest(STEAM);

        // The reported bug: friendship alone (pending row, no click)
        // must never activate.
        await expect(db.activateWatch(STEAM)).resolves.toBe(false);
        expect(await db.getWatchStatus(STEAM)).toBe('pending');

        // The click (consume) opens the gate.
        await db.issueConfirmToken(STEAM, hashFor('gate-1'), future);
        expect(await db.consumeConfirmToken(hashFor('gate-1'))).toBe(STEAM);
        await expect(db.activateWatch(STEAM)).resolves.toBe(true);
        expect(await db.getWatchStatus(STEAM)).toBe('active');
      });

      it('activateWatch still flips legacy pending rows with no accounts row', async () => {
        // Pre-confirmation-epic rows consented under friendship-activates;
        // gating them would silently kill working watches.
        await db.createWatchRequest('76561198000000009');
        await expect(db.activateWatch('76561198000000009')).resolves.toBe(
          true,
        );
      });

      it('activation gate equivalence: ensureActiveWatch and activateWatch agree on every account state', async () => {
        // The click-to-activate predicate lives in TWO hand-written
        // shapes (activateWatch's atomic UPDATE subqueries vs
        // ensureActiveWatch's read-then-flip) held apart on purpose —
        // extraction would cost activateWatch its single-statement
        // atomicity. This test is the shared tripwire instead: one matrix,
        // both gates, so a drift in either fails HERE (login re-opening
        // the confirmation bypass must never reach production).
        const setup = {
          legacy: (id: string) => db.createWatchRequest(id, 'pt'),
          unconfirmed: async (id: string) => {
            await db.createAccount(id, 'pt');
            await db.createWatchRequest(id, 'pt');
          },
          confirmed: (id: string) => confirmProfileForTests(db, id),
        };

        // Disjoint ids per (case, gate) — identical setup on both sides.
        const ids: Record<
          'legacy' | 'unconfirmed' | 'confirmed',
          { activateWatch: string; ensureActiveWatch: string }
        > = {
          legacy: {
            activateWatch: '76561198000000021',
            ensureActiveWatch: '76561198000000022',
          },
          unconfirmed: {
            activateWatch: '76561198000000023',
            ensureActiveWatch: '76561198000000024',
          },
          confirmed: {
            activateWatch: '76561198000000025',
            ensureActiveWatch: '76561198000000026',
          },
        };

        const checkBothGates = async (
          state: 'legacy' | 'unconfirmed' | 'confirmed',
          expected: boolean,
        ): Promise<void> => {
          const pair = ids[state];
          await setup[state](pair.activateWatch);
          await setup[state](pair.ensureActiveWatch);

          const byUpdate = await db.activateWatch(pair.activateWatch);
          const byLogin = await db.ensureActiveWatch(
            pair.ensureActiveWatch,
            'pt',
          );

          expect(byUpdate).toBe(expected);
          expect(byLogin.activated).toBe(expected);
          // Both gates converge on the SAME watch status, always.
          expect(await db.getWatchStatus(pair.activateWatch)).toBe(
            expected ? 'active' : 'pending',
          );
          expect(await db.getWatchStatus(pair.ensureActiveWatch)).toBe(
            expected ? 'active' : 'pending',
          );
        };

        await checkBothGates('legacy', true);
        await checkBothGates('unconfirmed', false);
        await checkBothGates('confirmed', true);
      });

      it('expiry scan lists only expired-unnoticed pending confirms', async () => {
        // A: expired, unconfirmed, pending -> listed.
        await db.createAccount(STEAM, 'pt');
        await db.createWatchRequest(STEAM, 'pt');
        await db.issueConfirmToken(STEAM, hashFor('exp-a'), past);
        // B: live token -> not listed.
        await db.createAccount('76561198000000002', 'en');
        await db.createWatchRequest('76561198000000002', 'en');
        await db.issueConfirmToken(
          '76561198000000002',
          hashFor('exp-b'),
          future,
        );
        // C: confirmed (consumed) -> not listed.
        await db.createAccount('76561198000000003');
        await db.createWatchRequest('76561198000000003');
        await db.issueConfirmToken(
          '76561198000000003',
          hashFor('exp-c'),
          future,
        );
        expect(await db.consumeConfirmToken(hashFor('exp-c'))).toBe(
          '76561198000000003',
        );

        const found = await db.listExpiredUnnoticedConfirms();
        expect(found).toEqual([
          {
            steamId: STEAM,
            watchLocale: 'pt',
            accountLocale: 'pt',
            expiresAt: past,
          },
        ]);
      });

      it('markExpireNoticed is conditional: a concurrent click wins', async () => {
        await db.createAccount(STEAM);
        await db.createWatchRequest(STEAM);
        await db.issueConfirmToken(STEAM, hashFor('exp-m'), past);

        // Still unconfirmed: marking succeeds and the scan goes quiet.
        expect(await db.markExpireNoticed(STEAM, past)).toBe(true);
        await expect(db.listExpiredUnnoticedConfirms()).resolves.toEqual([]);

        // A click landing first clears the token: the mark misses and the
        // poller must stand down (the user DID click — never nag them).
        await db.issueConfirmToken(STEAM, hashFor('exp-m2'), future);
        expect(await db.consumeConfirmToken(hashFor('exp-m2'))).toBe(STEAM);
        // Stale mark for the old generation: predicate misses (token gone).
        expect(await db.markExpireNoticed(STEAM, past)).toBe(false);
      });

      it('getAccountByConfirmTokenHash finds live tokens without spending them', async () => {
        await db.createAccount(STEAM, 'pt');
        await db.issueConfirmToken(STEAM, hashFor('lookup-1'), future);

        await expect(
          db.getAccountByConfirmTokenHash(hashFor('lookup-1')),
        ).resolves.toMatchObject({ steamId: STEAM, locale: 'pt' });

        // Non-consuming: the token still consumes exactly once afterwards,
        // and is unfindable once spent.
        expect(await db.consumeConfirmToken(hashFor('lookup-1'))).toBe(STEAM);
        await expect(
          db.getAccountByConfirmTokenHash(hashFor('lookup-1')),
        ).resolves.toBeNull();
      });

      it('re-issue after a notice re-arms the scan (no clearing write needed)', async () => {
        await db.createAccount(STEAM);
        await db.createWatchRequest(STEAM);
        await db.issueConfirmToken(STEAM, hashFor('exp-r1'), past);
        expect(await db.markExpireNoticed(STEAM, past)).toBe(true);
        await expect(db.listExpiredUnnoticedConfirms()).resolves.toEqual([]);

        // New generation, new expiry: noticed_for holds the OLD value, so
        // the scan picks it up again with zero extra writes.
        await db.issueConfirmToken(
          STEAM,
          hashFor('exp-r2'),
          '2001-01-01T00:00:00.000Z',
        );
        const found = await db.listExpiredUnnoticedConfirms();
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({
          steamId: STEAM,
          expiresAt: '2001-01-01T00:00:00.000Z',
        });
      });
    });
  });

  describe('clearConfirmToken (undelivered-token rollback, real SQL)', () => {
    const STEAM = '76561198000000001';
    const hashFor = (token: string) => db.hashConfirmToken(token);
    const future = '2999-01-01T00:00:00.000Z';

    it('clears exactly the issued hash and returns the account to never-issued', async () => {
      await db.createAccount(STEAM, 'pt');
      await db.issueConfirmToken(STEAM, hashFor('rb-1'), future);
      expect((await db.getAccount(STEAM))?.confirmTokenHash).toBe(
        hashFor('rb-1'),
      );

      // Wrong hash (a newer generation replaced the token mid-flight):
      // compare-and-delete refuses — state stands.
      expect(await db.clearConfirmToken(STEAM, hashFor('rb-other'))).toBe(
        false,
      );
      expect((await db.getAccount(STEAM))?.confirmTokenHash).toBe(
        hashFor('rb-1'),
      );

      // Exact hash: hash + expiry both go, confirmation untouched.
      expect(await db.clearConfirmToken(STEAM, hashFor('rb-1'))).toBe(true);
      const after = await db.getAccount(STEAM);
      expect(after?.confirmTokenHash).toBeNull();
      expect(after?.confirmExpiresAt).toBeNull();
      expect(after?.confirmedAt).toBeNull();

      // Back to never-issued: a fresh generation arms again (this is
      // what lets the next reconcile pass retry the delivery).
      expect(await db.issueConfirmToken(STEAM, hashFor('rb-2'), future)).toBe(
        true,
      );
    });

    it('never rolls back a consumed token (a concurrent click wins)', async () => {
      await db.createAccount(STEAM);
      await db.issueConfirmToken(STEAM, hashFor('rb-click'), future);
      expect(await db.consumeConfirmToken(hashFor('rb-click'))).toBe(STEAM);

      // The click cleared the hash and set confirmed_at — a late rollback
      // must be a no-op, never a confirmation eraser.
      expect(await db.clearConfirmToken(STEAM, hashFor('rb-click'))).toBe(
        false,
      );
      const account = await db.getAccount(STEAM);
      expect(account?.confirmedAt).not.toBeNull();
      expect(account?.confirmTokenHash).toBeNull();
    });

    it('returns false for an account that never issued (idempotent no-op)', async () => {
      await db.createAccount(STEAM);
      expect(await db.clearConfirmToken(STEAM, hashFor('rb-none'))).toBe(
        false,
      );
    });
  });

  describe('issueConfirmTokenIfAbsent (first-contact guard, real SQL)', () => {
    const STEAM = '76561198000000001';
    const hashFor = (token: string) => db.hashConfirmToken(token);
    const future = '2999-01-01T00:00:00.000Z';

    it('arms when no generation is outstanding, refuses when one is (no overwrite)', async () => {
      await db.createAccount(STEAM, 'pt');

      expect(await db.issueConfirmTokenIfAbsent(STEAM, hashFor('g-1'), future)).toBe(
        true,
      );
      expect((await db.getAccount(STEAM))?.confirmTokenHash).toBe(
        hashFor('g-1'),
      );

      // A live generation outstanding: the guarded issue loses instead of
      // overwriting (this is what lets a concurrent resend-lane issue win
      // deterministically instead of double-delivering).
      expect(await db.issueConfirmTokenIfAbsent(STEAM, hashFor('g-2'), future)).toBe(
        false,
      );
      expect((await db.getAccount(STEAM))?.confirmTokenHash).toBe(
        hashFor('g-1'),
      );
    });

    it('refuses on confirmed accounts and re-arms after a rollback', async () => {
      await db.createAccount(STEAM);
      await db.issueConfirmToken(STEAM, hashFor('g-c'), future);
      expect(await db.consumeConfirmToken(hashFor('g-c'))).toBe(STEAM);

      expect(await db.issueConfirmTokenIfAbsent(STEAM, hashFor('g-d'), future)).toBe(
        false,
      );

      // Post-rollback state (hash cleared): the next reconcile pass
      // re-arms normally — the recovery loop the rollback exists for.
      await db.createAccount('76561198000000002');
      await db.issueConfirmToken('76561198000000002', hashFor('g-e'), future);
      expect(await db.clearConfirmToken('76561198000000002', hashFor('g-e'))).toBe(
        true,
      );
      expect(
        await db.issueConfirmTokenIfAbsent(
          '76561198000000002',
          hashFor('g-f'),
          future,
        ),
      ).toBe(true);
    });
  });

  describe('bot heartbeat (bot-liveness bridge)', () => {
    const BOT_STEAM = '76561199000000001';

    it('round-trips the upsert: write, read, overwrite — still one row', async () => {
      await db.recordBotHeartbeat(true, BOT_STEAM);
      await expect(db.getBotHeartbeat()).resolves.toEqual({
        beatAt: expect.any(String),
        connected: true,
        steamId: BOT_STEAM,
        disconnectedSince: null,
      });

      // A later beat overwrites in place (single row, never grows).
      await db.recordBotHeartbeat(false, null);
      await expect(db.getBotHeartbeat()).resolves.toEqual({
        beatAt: expect.any(String),
        connected: false,
        steamId: null,
        disconnectedSince: expect.any(String),
      });
      const rows = await db.executeForTests(
        'SELECT COUNT(*) AS n FROM bot_heartbeat',
      );
      expect(Number(rows.rows[0].n)).toBe(1);
    });

    it('maintains disconnected_since atomically: earliest survives, reconnect clears', async () => {
      // First disconnected beat opens the window at its own beat time.
      await db.recordBotHeartbeat(false, null);
      const first = await db.getBotHeartbeat();
      expect(first?.disconnectedSince).toBe(first?.beatAt);
      expect(Number.isFinite(Date.parse(first?.disconnectedSince ?? ''))).toBe(
        true,
      );

      // A later disconnected beat must NOT restart the window (COALESCE
      // keeps the earliest) — this is the gate's sustained-outage clock.
      await db.recordBotHeartbeat(false, null);
      const second = await db.getBotHeartbeat();
      expect(second?.beatAt && second?.beatAt >= (first?.beatAt ?? '')).toBe(
        true,
      );
      expect(second?.disconnectedSince).toBe(first?.disconnectedSince);

      // Reconnect clears the window: the gate immediately trusts the bot
      // again (a reconnection genuinely restores login capability).
      await db.recordBotHeartbeat(true, BOT_STEAM);
      const reconnected = await db.getBotHeartbeat();
      expect(reconnected?.connected).toBe(true);
      expect(reconnected?.disconnectedSince).toBeNull();

      // A new disconnect opens a FRESH window (the old one is gone).
      await db.recordBotHeartbeat(false, null);
      const reopened = await db.getBotHeartbeat();
      expect(reopened?.disconnectedSince).toBe(reopened?.beatAt);
    });

    it('returns null before the first beat (fail-open upstream)', async () => {
      await expect(db.getBotHeartbeat()).resolves.toBeNull();
    });
  });

  describe('login funnel instrumentation (015, mid-steps 017)', () => {
    it('recordLoginFunnelEvent → getLoginFunnelStats round-trips per-session conversion on real SQL', async () => {
      // Session A clicks twice, completes once; session B clicks once,
      // never completes; one completion arrives cookieless (NULL session).
      await db.recordLoginFunnelEvent({
        event: 'login_cta_clicked',
        sessionId: 'session-a',
        searchId: 'search-1',
      });
      await db.recordLoginFunnelEvent({
        event: 'login_cta_clicked',
        sessionId: 'session-a',
        searchId: null,
      });
      await db.recordLoginFunnelEvent({
        event: 'login_cta_clicked',
        sessionId: 'session-b',
        searchId: null,
      });
      await db.recordLoginFunnelEvent({
        event: 'login_callback_hit',
        sessionId: 'session-a',
        searchId: 'search-1',
      });
      await db.recordLoginFunnelEvent({
        event: 'login_waiting_entered',
        sessionId: 'session-a',
        searchId: 'search-1',
      });
      await db.recordLoginFunnelEvent({
        event: 'login_completed',
        sessionId: 'session-a',
        searchId: 'search-1',
      });
      await db.recordLoginFunnelEvent({
        event: 'login_completed',
        sessionId: null,
        searchId: null,
      });

      const stats = await db.getLoginFunnelStats();

      // Raw counts move with repeats; sessions deduplicate.
      expect(stats.ctaEvents).toBe(3);
      expect(stats.ctaSessions).toBe(2);
      // A returned (callback hit, then waited, then completed); B never
      // came back, so it is the Steam abandon and never entered waiting.
      expect(stats.callbackSessions).toBe(1);
      expect(stats.steamAbandonSessions).toBe(1);
      expect(stats.waitingSessions).toBe(1);
      // A completed after waiting: no leak.
      expect(stats.waitingLeakSessions).toBe(0);
      expect(stats.completions).toBe(2);
      expect(stats.completedSessions).toBe(1);
      // The NULL-session completion is unattributed (cookie never read or
      // click row lost) — counted for the health card, excluded from the rate.
      expect(stats.unattributedCompletions).toBe(1);
      // 1 of 2 clicking sessions converted (NULL completion excluded).
      expect(stats.conversionRate).toBe(50);
      expect(typeof stats.generatedAt).toBe('string');
    });

    it('waiting sessions without a completion read as leak; clicks without a return read as Steam abandon', async () => {
      // Session W: full click → return → waiting path, never completes
      // (logged into Steam, never added the bot). Session S: clicked,
      // never came back (left at Steam).
      for (const event of [
        'login_cta_clicked',
        'login_callback_hit',
        'login_waiting_entered',
      ] as const) {
        await db.recordLoginFunnelEvent({
          event,
          sessionId: 'session-w',
          searchId: null,
        });
      }
      await db.recordLoginFunnelEvent({
        event: 'login_cta_clicked',
        sessionId: 'session-s',
        searchId: null,
      });

      const stats = await db.getLoginFunnelStats();

      expect(stats.ctaSessions).toBe(2);
      expect(stats.callbackSessions).toBe(1);
      expect(stats.steamAbandonSessions).toBe(1);
      expect(stats.waitingSessions).toBe(1);
      expect(stats.waitingLeakSessions).toBe(1);
      expect(stats.completedSessions).toBe(0);
      expect(stats.unattributedCompletions).toBe(0);
      expect(stats.conversionRate).toBe(0);
    });

    it('a legacy completion without a callback row is NOT Steam abandon', async () => {
      // Pre-mid-step login: clicked + completed when no callback writer
      // existed. Pins the NOT-completed guard in the abandon subquery —
      // without it this session reads as "left at Steam".
      await db.recordLoginFunnelEvent({
        event: 'login_cta_clicked',
        sessionId: 'session-legacy',
        searchId: null,
      });
      await db.recordLoginFunnelEvent({
        event: 'login_completed',
        sessionId: 'session-legacy',
        searchId: null,
      });

      const stats = await db.getLoginFunnelStats();

      expect(stats.ctaSessions).toBe(1);
      expect(stats.callbackSessions).toBe(0);
      expect(stats.completedSessions).toBe(1);
      expect(stats.steamAbandonSessions).toBe(0);
      expect(stats.conversionRate).toBe(100);
    });

    it('a callback_hit without a click row counts as returned, never as abandon', async () => {
      // CTA beacon blocked client-side but the ctx cookie survived: the
      // return is real, the click row never landed. Returned is NOT
      // intersected with clicks (diagnostic completeness beats rate
      // purity here — the rate keeps its own intersection).
      await db.recordLoginFunnelEvent({
        event: 'login_callback_hit',
        sessionId: 'session-noclick',
        searchId: null,
      });

      const stats = await db.getLoginFunnelStats();

      expect(stats.ctaSessions).toBe(0);
      expect(stats.callbackSessions).toBe(1);
      expect(stats.steamAbandonSessions).toBe(0);
      expect(stats.conversionRate).toBeNull();
    });

    it('NULL-session mid-steps count in no session metric', async () => {
      // CTA cookie absent/unreadable at the callback: volume rows exist
      // but join to nothing — COUNT DISTINCT skips NULLs on every card.
      await db.recordLoginFunnelEvent({
        event: 'login_callback_hit',
        sessionId: null,
        searchId: null,
      });
      await db.recordLoginFunnelEvent({
        event: 'login_waiting_entered',
        sessionId: null,
        searchId: null,
      });

      const stats = await db.getLoginFunnelStats();

      expect(stats.callbackSessions).toBe(0);
      expect(stats.waitingSessions).toBe(0);
      expect(stats.waitingLeakSessions).toBe(0);
      expect(stats.unattributedCompletions).toBe(0);
    });

    it('reports a null conversion rate on an empty funnel (no data, not zero)', async () => {
      const stats = await db.getLoginFunnelStats();

      expect(stats.ctaEvents).toBe(0);
      expect(stats.completions).toBe(0);
      expect(stats.unattributedCompletions).toBe(0);
      expect(stats.conversionRate).toBeNull();
    });

    it('a completion whose CTA beacon was lost never pushes the rate past 100%', async () => {
      // The exact failure mode the intersection guards: the ctx cookie is
      // written client-side even when the beacon POST fails (ad-blockers
      // on /recordAnalyticsLogin, keepalive raced by the navigation), so
      // the completion hook records a session that never clicked. Without
      // the intersection this reads as 2/1 = 200% conversion.
      await db.recordLoginFunnelEvent({
        event: 'login_cta_clicked',
        sessionId: 'session-a',
        searchId: null,
      });
      await db.recordLoginFunnelEvent({
        event: 'login_completed',
        sessionId: 'session-a',
        searchId: null,
      });
      // Beacon lost: completed, but no click row ever landed.
      await db.recordLoginFunnelEvent({
        event: 'login_completed',
        sessionId: 'session-lost',
        searchId: null,
      });

      const stats = await db.getLoginFunnelStats();

      // Raw completion total keeps the unattributable one (observable
      // beacon loss), but the rate intersects: 1/1, never 200.
      expect(stats.completions).toBe(2);
      expect(stats.ctaSessions).toBe(1);
      expect(stats.completedSessions).toBe(1);
      // Health signal: the beacon-lost completion is visible on the panel.
      expect(stats.unattributedCompletions).toBe(1);
      expect(stats.conversionRate).toBe(100);
    });
  });

  describe('dashboard fast path (aggregates + capped history)', () => {
    it('019 migration created the dashboard-stats read-path indexes', async () => {
      const found = await db.executeForTests(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('idx_searches_searched_at', 'idx_friends_steam_id', 'idx_games_snapshot_name') ORDER BY name",
      );
      expect(found.rows.map((row) => row.name).sort()).toEqual([
        'idx_friends_steam_id',
        'idx_games_snapshot_name',
        'idx_searches_searched_at',
      ]);
    });

    it('getDashboardStats matches getSearchRecords-derived aggregates on real SQL', async () => {
      // Three searches exercising every normalization seam: lowercase
      // country (canonicalized), missing meta (unknown buckets), shared
      // friend + shared location across searches (bucket merging), cheater
      // rows on two of three.
      const saoPaulo = { cityName: 'Sao Paulo', countryCode: 'BR' };
      const a = await db.recordSearch({
        profile: { steamId: '76561198000000001', nickname: 'Alice', gcName: 'gcA' },
        friends: [
          { steamId: '76561198000000009', nickname: 'Zed', gcName: 'gcZ', countryCode: 'US' },
          { steamId: '76561198000000010', nickname: 'Yara' },
        ],
        gamesSnapshot: [
          { name: 'Counter-Strike 2', playtimeHours: 100 },
          { name: 'Dota 2', playtimeHours: 10 },
        ],
        locationGuess: [{ location: saoPaulo, probability: 0.9 }],
        isCSActive: true,
        requesterLocale: 'pt',
        requesterCountry: 'br',
        requesterBrowserLanguage: 'pt-BR',
        device: 'desktop',
        durationMs: 1000,
      });
      const b = await db.recordSearch({
        profile: { steamId: '76561198000000002', nickname: 'Bob' },
        friends: [{ steamId: '76561198000000009', nickname: 'Zed' }],
        friendsVisibility: 'private',
        gamesSnapshot: [{ name: 'Counter-Strike 2', playtimeHours: 50 }],
        locationGuess: [{ location: saoPaulo, probability: 0.8 }],
        isCSActive: false,
        requesterLocale: 'en',
        requesterCountry: 'US',
        requesterBrowserLanguage: 'en-US',
        device: 'mobile',
        durationMs: 2000,
      });
      await db.recordSearch({
        profile: { steamId: '76561198000000003', nickname: 'Carol' },
        friends: [],
      });
      await db.attachCheaterProbability(a.id, {
        score: 70,
        bannedFriendsCount: 1,
        computedAt: '2026-09-30T00:01:00.000Z',
      });
      await db.attachCheaterProbability(b.id, {
        score: 20,
        bannedFriendsCount: 0,
        computedAt: '2026-09-30T00:02:00.000Z',
      });

      // Old path: full records, aggregates derived client-side exactly
      // like dashboardTemplate.ts does (the behavior being preserved).
      const records = await db.getSearchRecords();
      expect(records).toHaveLength(3);
      const stats = await db.getDashboardStats();

      expect(stats.summary.totalSearches).toBe(records.length);
      expect(stats.summary.privateListSearches).toBe(
        records.filter((r) => r.friendsVisibility === 'private').length,
      );
      expect(stats.summary.privateListSearches).toBe(1);
      expect(stats.summary.uniqueProfiles).toBe(
        new Set(records.map((r) => r.profile.steamId)).size,
      );
      expect(stats.summary.totalFriends).toBe(
        records.reduce((sum, r) => sum + r.friends.length, 0),
      );
      expect(stats.summary.uniqueFriends).toBe(2);
      expect(stats.summary.gcMatches).toBe(1);
      expect(stats.summary.avgDurationMs).toBe(1500);
      expect(stats.searchTimestamps).toEqual(
        records.map((r) => r.searchedAt),
      );
      expect(stats.localeCounts).toEqual({ pt: 1, en: 1, unknown: 1 });
      expect(stats.deviceCounts).toEqual({
        desktop: 1,
        mobile: 1,
        unknown: 1,
      });
      expect(stats.browserLangCounts).toEqual({
        'pt-br': 1,
        'en-us': 1,
        unknown: 1,
      });
      // Lowercase 'br' canonicalizes identically on both paths.
      expect(stats.countryCounts).toEqual({ BR: 1, US: 1, unknown: 1 });
      expect(stats.cheaterRows).toHaveLength(2);
      expect(stats.cheaterRows.map((r) => r.score).sort()).toEqual([20, 70]);
      // By steamId, not by position: rapid inserts can share a millisecond
      // and ids carry a random suffix, so row order ties are undefined.
      const aliceCheater = stats.cheaterRows.find(
        (r) => r.steamId === '76561198000000001',
      );
      expect(aliceCheater?.friendCount).toBe(2);
      // GROUP BY order is engine-undefined — compare as sets.
      expect(stats.games).toHaveLength(2);
      expect(stats.games).toContainEqual({
        name: 'Counter-Strike 2',
        totalHours: 150,
        profilesCount: 2,
      });
      expect(stats.games).toContainEqual({
        name: 'Dota 2',
        totalHours: 10,
        profilesCount: 1,
      });
      expect(stats.totalProfilesForGames).toBe(3);
      expect(stats.csActiveCount).toBe(1);
      // Same location payload twice merges into one bucket of 2.
      expect(stats.locations).toHaveLength(1);
      expect(stats.locations[0].count).toBe(2);
      expect(JSON.parse(stats.locations[0].location)).toEqual(saoPaulo);
      expect(stats.topProfiles).toHaveLength(3);
      // Zed's meta comes from B's row (last-wins: entries ASC overwrite,
      // and B's Zed carries no gcName/country) — identical to the old
      // client-side overwrite, which this expectation would have caught
      // had the SQL picked A's richer row instead.
      expect(stats.topFriends).toEqual([
        {
          steamId: '76561198000000009',
          nickname: 'Zed',
          gcName: null,
          countryCode: null,
          count: 2,
        },
        {
          steamId: '76561198000000010',
          nickname: 'Yara',
          gcName: null,
          countryCode: null,
          count: 1,
        },
      ]);
      expect(typeof stats.generatedAt).toBe('string');
    });

    it('counts only the first guess per search (2nd/3rd guesses never inflate locations)', async () => {
      // Same [0] location on two searches, different 2nd/3rd guesses: one
      // bucket of 2, not six rows across three buckets.
      const shared = { cityName: 'Sao Paulo', countryCode: 'BR' };
      await db.recordSearch({
        profile: { steamId: '76561198000000021', nickname: 'L1' },
        friends: [],
        locationGuess: [
          { location: shared, probability: 0.9 },
          { location: { cityName: 'Rio', countryCode: 'BR' }, probability: 0.05 },
          { location: { cityName: 'Lima', countryCode: 'PE' }, probability: 0.05 },
        ],
      });
      await db.recordSearch({
        profile: { steamId: '76561198000000022', nickname: 'L2' },
        friends: [],
        locationGuess: [
          { location: shared, probability: 0.7 },
          { location: { cityName: 'Bogota', countryCode: 'CO' }, probability: 0.3 },
        ],
      });

      const stats = await db.getDashboardStats();

      expect(stats.locations).toHaveLength(1);
      expect(stats.locations[0].count).toBe(2);
      expect(JSON.parse(stats.locations[0].location)).toEqual(shared);
    });

    it('orders ranking ties by steam_id (repeated loads are stable)', async () => {
      await db.recordSearch({
        profile: { steamId: '76561198000000032', nickname: 'TieB' },
        friends: [],
      });
      await db.recordSearch({
        profile: { steamId: '76561198000000031', nickname: 'TieA' },
        friends: [],
      });

      const stats = await db.getDashboardStats();

      // Both n=1: the tiebreak (not insertion order) decides.
      expect(stats.topProfiles.map((p) => p.steamId)).toEqual([
        '76561198000000031',
        '76561198000000032',
      ]);
    });

    it('unions the volume and engagement top-20 (engagement-only games survive)', async () => {
      // 21 games where the volume and engagement top-20s diverge: Vol19 is
      // 21st by volume but top-20 by engagement, Vol0 the reverse. The
      // merged list must carry BOTH (client re-sorts per chart), with exact
      // aggregates — this is the only shape that exercises the engagement
      // ORDER BY and the union on real SQL.
      const vol = Array.from({ length: 20 }, (_, i) => ({
        name: `Vol${i}`,
        playtimeHours: 10,
      }));
      await db.recordSearch({
        profile: { steamId: '76561198000000041', nickname: 'V1' },
        friends: [],
        gamesSnapshot: vol,
      });
      await db.recordSearch({
        profile: { steamId: '76561198000000042', nickname: 'V2' },
        friends: [],
        gamesSnapshot: [
          { name: 'Solo', playtimeHours: 95 },
          { name: 'Vol0', playtimeHours: 1 },
        ],
      });

      const stats = await db.getDashboardStats();

      expect(stats.games).toHaveLength(21);
      expect(stats.games).toContainEqual({
        name: 'Vol19',
        totalHours: 10,
        profilesCount: 1,
      });
      expect(stats.games).toContainEqual({
        name: 'Vol0',
        totalHours: 11,
        profilesCount: 2,
      });
      expect(stats.games).toContainEqual({
        name: 'Solo',
        totalHours: 95,
        profilesCount: 1,
      });
    });

    it('matches the old two-query top-20 union at the boundary (ties, divergence, orphans)', async () => {
      // 35 games where the volume and engagement top-20s genuinely diverge
      // past the LIMIT cutoff (the small-shapes tests above never cut
      // anything): E-games top both charts, V-games fill volume-only slots,
      // S-games fill engagement-only slots, all S-games tie at 30h (name
      // tiebreak decides), and a Ghost game lives only on an orphan search
      // (profiles-less — must never appear). The new single-scan CTE must
      // return exactly the union of the two retired queries, run here as
      // the golden reference on the same snapshot.
      const steamId = (i: number): string => `7656119801000${1000 + i}`;
      const volGames = Array.from({ length: 20 }, (_, i) => ({
        name: `BV${String(i + 1).padStart(2, '0')}`,
        playtimeHours: 10,
      }));
      for (let s = 0; s < 5; s += 1) {
        // eslint-disable-next-line no-await-in-loop
        await db.recordSearch({
          profile: { steamId: steamId(s), nickname: `BV${s}` },
          friends: [],
          gamesSnapshot: volGames,
        });
      }
      for (let e = 0; e < 5; e += 1) {
        // eslint-disable-next-line no-await-in-loop
        await db.recordSearch({
          profile: { steamId: steamId(10 + e), nickname: `BE${e}` },
          friends: [],
          gamesSnapshot: [
            { name: `BE0${e + 1}`, playtimeHours: 200 },
          ],
        });
      }
      for (let t = 0; t < 10; t += 1) {
        // eslint-disable-next-line no-await-in-loop
        await db.recordSearch({
          profile: { steamId: steamId(20 + t), nickname: `BS${t}` },
          friends: [],
          gamesSnapshot: [{ name: `BS${t + 1}`, playtimeHours: 30 }],
        });
      }
      await db.executeForTests(
        "INSERT INTO searches (id, searched_at) VALUES ('orphan-games-search', '2026-09-30T00:00:00.000Z')",
      );
      await db.executeForTests(
        "INSERT INTO games_snapshot (search_id, name, playtime_hours) VALUES ('orphan-games-search', 'Ghost Game', 999)",
      );

      const stats = await db.getDashboardStats();

      // Golden reference: the two retired queries, verbatim, same snapshot.
      const runOldTop = async (orderBy: string) =>
        db.executeForTests(
          `SELECT name, SUM(playtime_hours) AS total_hours, COUNT(DISTINCT search_id) AS profiles FROM games_snapshot WHERE search_id IN (SELECT search_id FROM profiles) GROUP BY name ORDER BY ${orderBy} LIMIT 20`,
        );
      const oldVolume = await runOldTop('total_hours DESC, name ASC');
      const oldEngagement = await runOldTop(
        'total_hours * 1.0 / COUNT(DISTINCT search_id) DESC, name ASC',
      );
      const golden = new Map<string, { totalHours: number; profiles: number }>();
      for (const row of oldVolume.rows.concat(oldEngagement.rows)) {
        const r = row as Record<string, unknown>;
        if (typeof r.name === 'string' && !golden.has(r.name)) {
          golden.set(r.name, {
            totalHours: Number(r.total_hours),
            profiles: Number(r.profiles),
          });
        }
      }

      // Volume top-20 is E×5 + BV01..BV15 (20 tied at 50h → name cut);
      // engagement top-20 is E×5 + BS×10 + BV01..BV05 (20 tied at 10);
      // union is 5 + 15 + 10 = 30.
      expect(golden.size).toBe(30);
      expect(stats.games).toHaveLength(30);
      expect(
        new Map(
          stats.games.map((g) => [g.name, { totalHours: g.totalHours, profiles: g.profilesCount }]),
        ),
      ).toEqual(
        new Map(
          Array.from(golden.entries()).map(([name, v]) => [
            name,
            { totalHours: v.totalHours, profiles: v.profiles },
          ]),
        ),
      );
      // Tie membership is exact (not just the count): BV15 makes the volume
      // cut on name order, BV16 does not.
      expect(stats.games.map((g) => g.name)).toContain('BV15');
      expect(stats.games.map((g) => g.name)).not.toContain('BV16');
      // The orphan's 999h would top every chart — its absence proves the
      // JOIN excludes profiles-less searches like the old IN filter did.
      expect(stats.games.map((g) => g.name)).not.toContain('Ghost Game');
    });

    it('drops profile-less searches everywhere (never blank lines, never ghost buckets)', async () => {
      // Hand-edited/legacy corruption getSearchRecords drops: raw INSERT
      // with no profiles row, plus a cheater row attached to it. The
      // orphan must not leak into ANY population — totals, cheater rows,
      // timestamps, breakdowns, friends/games/locations or history alike.
      // One valid search alongside proves the orphan neither counts nor
      // eats a history window slot (INNER JOIN, not LEFT + drop).
      const valid = await db.recordSearch({
        profile: { steamId: '76561198000000001', nickname: 'Alice' },
        friends: [{ steamId: '76561198000000002', nickname: 'Bob' }],
        gamesSnapshot: [{ name: 'Counter-Strike 2', playtimeHours: 5 }],
        locationGuess: [
          { location: { cityName: 'Sao Paulo', countryCode: 'BR' }, probability: 0.9 },
        ],
      });
      await db.executeForTests(
        "INSERT INTO searches (id, searched_at) VALUES ('orphan-search', '2026-09-30T00:00:00.000Z')",
      );
      await db.executeForTests(
        "INSERT INTO cheater_results (search_id, score, banned_friends_count, computed_at) VALUES ('orphan-search', 99, 0, '2026-09-30T00:01:00.000Z')",
      );
      await db.executeForTests(
        "INSERT INTO friends (search_id, steam_id, nickname) VALUES ('orphan-search', '76561198000000099', 'Ghost')",
      );
      await db.executeForTests(
        "INSERT INTO games_snapshot (search_id, name, playtime_hours) VALUES ('orphan-search', 'Ghost Game', 999)",
      );
      await db.executeForTests(
        "INSERT INTO location_guesses (search_id, location, probability) VALUES ('orphan-search', '{\"cityName\":\"Ghost Town\"}', 1)",
      );

      const stats = await db.getDashboardStats();
      const history = await db.getDashboardHistory();

      expect(stats.summary.totalSearches).toBe(1);
      expect(stats.summary.uniqueFriends).toBe(1);
      expect(stats.summary.totalFriends).toBe(1);
      expect(stats.cheaterRows).toEqual([]);
      expect(stats.searchTimestamps).toHaveLength(1);
      expect(stats.localeCounts).toEqual({ unknown: 1 });
      expect(stats.deviceCounts).toEqual({ unknown: 1 });
      expect(stats.countryCounts).toEqual({ unknown: 1 });
      expect(stats.browserLangCounts).toEqual({ unknown: 1 });
      // Only the valid search's game/location/friend populations survive.
      expect(stats.games).toEqual([
        { name: 'Counter-Strike 2', totalHours: 5, profilesCount: 1 },
      ]);
      expect(stats.locations).toHaveLength(1);
      expect(JSON.parse(stats.locations[0].location)).toEqual({
        cityName: 'Sao Paulo',
        countryCode: 'BR',
      });
      expect(stats.topFriends.map((f) => f.steamId)).toEqual([
        '76561198000000002',
      ]);
      // ...and the history window holds the valid search, undiluted.
      expect(history.map((r) => r.id)).toEqual([valid.id]);
    });

    it('getDashboardHistory caps newest-first with full row shape (no games leg)', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        const record = await db.recordSearch({
          profile: { steamId: `7656119800000010${i}`, nickname: `H${i}` },
          friends: [{ steamId: '76561198000000099', nickname: 'Zed' }],
          gamesSnapshot: [{ name: 'Counter-Strike 2', playtimeHours: 5 }],
        });
        ids.push(record.id);
      }

      const page = await db.getDashboardHistory(2);

      // Capped at the limit, newest-first (ISO strings sort
      // chronologically — no exact-id assumption: rapid inserts can share
      // a millisecond and ids carry a random suffix, so ties are
      // implementation-defined).
      expect(page).toHaveLength(2);
      expect(page[0].searchedAt >= page[1].searchedAt).toBe(true);
      page.forEach((row) => {
        expect(ids).toContain(row.id);
      });
      // …with the full row shape the history table renders (friends list
      // included) but no games leg (no panel reads per-row games).
      expect(page[0].friends).toHaveLength(1);
      expect(page[0].friends[0].nickname).toBe('Zed');
      expect(page[0].gamesSnapshot).toBeNull();

      const all = await db.getDashboardHistory();
      expect(all).toHaveLength(3);
    });
  });

  describe('login popup instrumentation (016)', () => {
    it('recordLoginPopupEvent → popup stats round-trip with temporal attribution on real SQL', async () => {
      // Session A: shown twice, clicks once, completes AFTER the click →
      // attributed. Session B: shown + clicked, never completes. Session C:
      // completes with NO popup click (navbar login) → unattributed here.
      // Session D: popup click AFTER an (earlier, navbar) completion →
      // must NOT attribute (temporal join, not bare intersection).
      await db.recordLoginPopupEvent({
        event: 'login_popup_shown',
        sessionId: 'session-a',
        searchId: null,
      });
      await db.recordLoginPopupEvent({
        event: 'login_popup_shown',
        sessionId: 'session-a',
        searchId: null,
      });
      await db.recordLoginPopupEvent({
        event: 'login_popup_shown',
        sessionId: 'session-b',
        searchId: 'search-1',
      });
      await db.recordLoginFunnelEvent({
        event: 'login_completed',
        sessionId: 'session-c',
        searchId: null,
      });
      await db.recordLoginPopupEvent({
        event: 'login_popup_cta_clicked',
        sessionId: 'session-a',
        searchId: null,
      });
      await db.recordLoginPopupEvent({
        event: 'login_popup_cta_clicked',
        sessionId: 'session-b',
        searchId: null,
      });
      // Completion AFTER the click. created_at has millisecond precision
      // and the DAL stamps it internally, so back-to-back inserts could
      // share a millisecond and flake the strict `<` join — force a clock
      // step instead of hoping I/O spacing suffices.
      await new Promise((resolve) => {
        setTimeout(resolve, 1100);
      });
      await db.recordLoginFunnelEvent({
        event: 'login_completed',
        sessionId: 'session-a',
        searchId: null,
      });
      await db.recordLoginFunnelEvent({
        event: 'login_completed',
        sessionId: 'session-d',
        searchId: null,
      });
      await db.recordLoginPopupEvent({
        event: 'login_popup_cta_clicked',
        sessionId: 'session-d',
        searchId: null,
      });

      const stats = await db.getLoginFunnelStats();

      expect(stats.popup.popupShown).toBe(3);
      expect(stats.popup.popupShownSessions).toBe(2);
      expect(stats.popup.popupClicks).toBe(3);
      expect(stats.popup.popupClickSessions).toBe(3);
      // Only session-a (click strictly before completion). Session-c has
      // no click at all; session-d clicked AFTER completing.
      expect(stats.popup.popupAttributedSignins).toBe(1);
      expect(stats.popup.popupConversionRate).toBe((1 / 3) * 100);
    });

    it('reports a null popup rate on an empty popup table (no data, not zero)', async () => {
      const stats = await db.getLoginFunnelStats();

      expect(stats.popup.popupShown).toBe(0);
      expect(stats.popup.popupConversionRate).toBeNull();
      // Navbar funnel untouched by the empty popup table.
      expect(stats.ctaEvents).toBe(0);
      expect(stats.conversionRate).toBeNull();
    });
  });

  describe('modal engagement instrumentation (018)', () => {
    it('recordModalEvent → getModalStats round-trips raw per-modal counts on real SQL', async () => {
      // Repeats count (raw volume, no sessions): sponsor shown twice,
      // CTA once, closed once, dismissed once; support shown once with no
      // engagement; login_prompt shown + CTA + close, never dismissed.
      const events: Array<{ modal: 'sponsor' | 'support' | 'login_prompt'; event: 'shown' | 'cta_clicked' | 'closed' | 'dismissed' }> = [
        { modal: 'sponsor', event: 'shown' },
        { modal: 'sponsor', event: 'shown' },
        { modal: 'sponsor', event: 'cta_clicked' },
        { modal: 'sponsor', event: 'closed' },
        { modal: 'sponsor', event: 'dismissed' },
        { modal: 'support', event: 'shown' },
        { modal: 'login_prompt', event: 'shown' },
        { modal: 'login_prompt', event: 'cta_clicked' },
        { modal: 'login_prompt', event: 'closed' },
      ];
      for (const { modal, event } of events) {
        await db.recordModalEvent({ modal, event });
      }

      const stats = await db.getModalStats();

      expect(stats.sponsor).toEqual({
        shown: 2,
        ctaClicks: 1,
        closed: 1,
        dismissed: 1,
      });
      expect(stats.support).toEqual({
        shown: 1,
        ctaClicks: 0,
        closed: 0,
        dismissed: 0,
      });
      expect(stats.loginPrompt).toEqual({
        shown: 1,
        ctaClicks: 1,
        closed: 1,
        dismissed: 0,
      });
      expect(typeof stats.generatedAt).toBe('string');
    });

    it('reports zeros on an empty modal table (no data, not null)', async () => {
      const stats = await db.getModalStats();

      expect(stats.sponsor).toEqual({
        shown: 0,
        ctaClicks: 0,
        closed: 0,
        dismissed: 0,
      });
      expect(stats.support.shown).toBe(0);
      expect(stats.loginPrompt.shown).toBe(0);
    });

    it.each(
      MODAL_KINDS.flatMap((modal) =>
        MODAL_EVENTS.map((event) => [modal, event] as const),
      ),
    )('accepts %s × %s (tuples ↔ event CHECK)', async (modal, event) => {
      // Pins the single-source claim in types.ts: every tuple pair must
      // insert cleanly. Only the EVENT set carries a SQL CHECK (modal has
      // none by design) — a CHECK edit that drops an event fails here,
      // not on Turso (wiped per test, so pairs never collide).
      await expect(
        db.recordModalEvent({ modal, event }),
      ).resolves.toBeUndefined();
    });

    it('rejects rows outside the event allowlist (modal has no CHECK by design)', async () => {
      // Unknown modals are accepted at the DB level (zero-migration
      // evolution — see 018) and silently ignored by getModalStats, which
      // maps only known modals: panel corruption is impossible either way.
      // Unknown EVENTS stay rejected (stable set, data-quality guard).
      await db.executeForTests(
        "INSERT INTO modal_events (modal, event, created_at) VALUES ('donate', 'shown', '2026-02-01T00:00:00.000Z')",
      );
      const stats = await db.getModalStats();
      expect(stats.sponsor.shown).toBe(0);
      expect(stats.support.shown).toBe(0);
      expect(stats.loginPrompt.shown).toBe(0);

      await expect(
        db.executeForTests(
          "INSERT INTO modal_events (modal, event, created_at) VALUES ('sponsor', 'hovered', '2026-02-01T00:00:00.000Z')",
        ),
      ).rejects.toThrow();
    });
  });

  describe('migration 022_ban_watch_alert_state.sql backfill against real libSQL', () => {
    it('backfills preexisting_ban and earliest revealed_at from pre-022 rows', async () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { createClient } = require('@libsql/client');
      const client = createClient({ url: 'file::memory:' });
      try {
        const banWatchSql = fs.readFileSync(
          path.join(__dirname, 'migrations', '012_ban_watch.sql'),
          'utf8',
        );
        for (const stmt of splitSqlStatements(MIGRATION_SQL)) {
          // eslint-disable-next-line no-await-in-loop
          await client.execute(stmt);
        }
        for (const stmt of splitSqlStatements(banWatchSql)) {
          // eslint-disable-next-line no-await-in-loop
          await client.execute(stmt);
        }

        const sub = '76561198000000001';
        await client.execute({
          sql: `INSERT INTO ban_watch_subscriptions
                (id, subscriber_steam_id, target_steam_id, search_id, subscribed_at, notified_at)
                VALUES
                  (1, ?, '76561198000000011', NULL, '2026-09-25T14:03:51.664Z', '2026-09-25T14:03:51.664Z'),
                  (2, ?, '76561198000000012', NULL, '2026-09-26T19:11:04.284Z', '2026-09-26T19:11:04.735Z'),
                  (3, ?, '76561198000000013', NULL, '2026-10-01T00:00:00.000Z', '2026-10-02T00:00:00.000Z'),
                  (4, ?, '76561198000000014', NULL, '2026-10-05T00:00:00.000Z', NULL)`,
          args: [sub, sub, sub, sub],
        });
        await client.execute({
          sql: `INSERT INTO ban_watch_reveals (subscriber_steam_id, target_steam_id, clicked_at)
                VALUES
                  (?, '76561198000000012', '2026-10-31T10:00:00.000Z'),
                  (?, '76561198000000012', '2026-09-26T19:14:00.000Z')`,
          args: [sub, sub],
        });

        const migration022Sql = fs.readFileSync(
          path.join(__dirname, 'migrations', '022_ban_watch_alert_state.sql'),
          'utf8',
        );
        for (const stmt of splitSqlStatements(migration022Sql)) {
          // eslint-disable-next-line no-await-in-loop
          await client.execute(stmt);
        }

        const result = await client.execute(
          'SELECT id, preexisting_ban, revealed_at FROM ban_watch_subscriptions ORDER BY id ASC',
        );
        expect(result.rows).toEqual([
          { id: 1, preexisting_ban: 1, revealed_at: null },
          {
            id: 2,
            preexisting_ban: 0,
            revealed_at: '2026-09-26T19:14:00.000Z',
          },
          { id: 3, preexisting_ban: 0, revealed_at: null },
          { id: 4, preexisting_ban: 0, revealed_at: null },
        ]);
      } finally {
        client.close();
      }
    });
  });

  describe('ban-watch alert state against real libSQL', () => {
    const SUB = '76561198000000001';
    const TARGET_A = '76561198000000011';
    const TARGET_B = '76561198000000012';
    const TARGET_C = '76561198000000013';

    it('excludes preexisting bans from both sweep queue and web inbox', async () => {
      const { subscription } = await db.createBanSubscription(
        SUB,
        TARGET_A,
        null,
        true,
      );
      expect(subscription.preexistingBan).toBe(true);
      expect(subscription.notifiedAt).not.toBeNull();
      await expect(db.listUnnotifiedBanSubscriptions(TARGET_A)).resolves.toEqual(
        [],
      );
      await expect(db.listBanAlertsForSubscriber(SUB)).resolves.toEqual([]);
    });

    it('hides target identity while unrevealed and discloses nickname when revealed', async () => {
      await db.executeForTests(
        "INSERT INTO searches (id, searched_at) VALUES ('s-orig', '2026-09-01T00:00:00.000Z')",
      );
      await db.executeForTests(
        `INSERT INTO profiles (search_id, steam_id, nickname) VALUES ('s-orig', '${TARGET_A}', 'PlayerAlpha')`,
      );
      const { subscription } = await db.createBanSubscription(
        SUB,
        TARGET_A,
        's-orig',
        false,
      );
      await db.executeForTests(
        "UPDATE ban_watch_subscriptions SET notified_at = '2026-09-10T00:00:00.000Z' WHERE id = ?",
        [subscription.id],
      );

      const unrevealed = await db.listBanAlertsForSubscriber(SUB);
      expect(unrevealed).toHaveLength(1);
      expect(unrevealed[0]).toMatchObject({
        id: subscription.id,
        revealedAt: null,
      });
      expect(unrevealed[0]).not.toHaveProperty('targetSteamId');
      expect(unrevealed[0]).not.toHaveProperty('targetNickname');

      const firstReveal = await db.recordBanReveal(
        subscription.id,
        SUB,
        TARGET_A,
      );
      const revealed = await db.listBanAlertsForSubscriber(SUB);
      expect(revealed).toEqual([
        {
          id: subscription.id,
          subscribedAt: subscription.subscribedAt,
          notifiedAt: '2026-09-10T00:00:00.000Z',
          revealedAt: firstReveal.revealedAt,
          targetSteamId: TARGET_A,
          targetNickname: 'PlayerAlpha',
        },
      ]);

      // Repeat call preserves original revealed_at via COALESCE while appending click row.
      await new Promise((resolve) => {
        setTimeout(resolve, 15);
      });
      await db.recordBanReveal(subscription.id, SUB, TARGET_A);
      const afterRepeat = await db.getBanSubscriptionById(subscription.id);
      expect(afterRepeat?.revealedAt).toBe(firstReveal.revealedAt);
      const revealCount = await db.executeForTests(
        'SELECT COUNT(*) AS n FROM ban_watch_reveals WHERE subscriber_steam_id = ? AND target_steam_id = ?',
        [SUB, TARGET_A],
      );
      expect(Number(revealCount.rows[0].n)).toBe(2);
    });

    it('falls back to newest non-empty profile nickname when search_id is null or deleted, else null', async () => {
      await db.executeForTests(
        `INSERT INTO searches (id, searched_at) VALUES
          ('s-old', '2026-08-01T00:00:00.000Z'),
          ('s-new', '2026-09-01T00:00:00.000Z'),
          ('s-ws', '2026-09-05T00:00:00.000Z')`,
      );
      await db.executeForTests(
        `INSERT INTO profiles (search_id, steam_id, nickname) VALUES
          ('s-old', '${TARGET_B}', 'OldNick'),
          ('s-new', '${TARGET_B}', '  NewNick  '),
          ('s-ws', '${TARGET_B}', '   ')`,
      );
      const subB = await db.createBanSubscription(SUB, TARGET_B, null, false);
      const subC = await db.createBanSubscription(SUB, TARGET_C, 'deleted-search', false);
      await db.executeForTests(
        "UPDATE ban_watch_subscriptions SET notified_at = '2026-09-10T00:00:00.000Z', revealed_at = '2026-09-11T00:00:00.000Z' WHERE id IN (?, ?)",
        [subB.subscription.id, subC.subscription.id],
      );

      const alerts = await db.listBanAlertsForSubscriber(SUB);
      const byId = new Map(alerts.map((a) => [a.id, a]));
      expect(byId.get(subB.subscription.id)).toMatchObject({
        targetSteamId: TARGET_B,
        targetNickname: 'NewNick',
      });
      expect(byId.get(subC.subscription.id)).toMatchObject({
        targetSteamId: TARGET_C,
        targetNickname: null,
      });
    });
  });

  describe('player_cheater_verdicts against real libSQL', () => {
    const TARGET = '76561198000000099';

    it('round-trips upsert/read, classifies outcome, and overwrites on repeat calculation', async () => {
      await db.upsertVerifiedCheaterVerdict(TARGET, 0.72);
      const first = await db.getVerifiedCheaterVerdict(TARGET);
      expect(first).toMatchObject({ score: 0.72, outcome: 'highlySuspect' });
      expect(typeof first?.computedAt).toBe('string');

      await db.upsertVerifiedCheaterVerdict(TARGET, 0.15);
      const second = await db.getVerifiedCheaterVerdict(TARGET);
      expect(second).toMatchObject({ score: 0.15, outcome: 'veryTrusted' });
    });

    it('returns null for missing or expired (> maxAgeDays) verdicts', async () => {
      await expect(db.getVerifiedCheaterVerdict(TARGET)).resolves.toBeNull();

      const oldIso = new Date(Date.now() - 40 * 86_400_000).toISOString();
      await db.upsertVerifiedCheaterVerdict(TARGET, 0.8, oldIso);
      await expect(db.getVerifiedCheaterVerdict(TARGET, 30)).resolves.toBeNull();
      await expect(
        db.getVerifiedCheaterVerdict(TARGET, 60),
      ).resolves.toMatchObject({ score: 0.8, outcome: 'highlySuspect' });
    });

    it('no-ops/returns null cleanly when DATABASE_URL is unset', async () => {
      const savedUrl = process.env.DATABASE_URL;
      delete process.env.DATABASE_URL;
      try {
        await expect(
          db.upsertVerifiedCheaterVerdict(TARGET, 0.5),
        ).resolves.toBeUndefined();
        await expect(db.getVerifiedCheaterVerdict(TARGET)).resolves.toBeNull();
      } finally {
        process.env.DATABASE_URL = savedUrl;
      }
    });

    it('rejects malformed steamId or out-of-range score', async () => {
      await expect(
        db.upsertVerifiedCheaterVerdict('not-a-steamid', 0.5),
      ).rejects.toThrow(/17 digits/);
      await expect(
        db.upsertVerifiedCheaterVerdict(TARGET, -0.5),
      ).rejects.toThrow(/score/);
      await expect(
        db.getVerifiedCheaterVerdict('not-a-steamid'),
      ).rejects.toThrow(/17 digits/);
    });

    it('reads multiple verified verdicts in one batch query (skipping expired/missing)', async () => {
      const other = '76561198000000098';
      const expired = '76561198000000097';
      await db.upsertVerifiedCheaterVerdict(TARGET, 0.72);
      await db.upsertVerifiedCheaterVerdict(other, 0.12);
      const oldIso = new Date(Date.now() - 45 * 86_400_000).toISOString();
      await db.upsertVerifiedCheaterVerdict(expired, 0.9, oldIso);

      const map = await db.getVerifiedCheaterVerdictsBatch([
        TARGET,
        other,
        expired,
        '76561198000000096',
        'bad-id',
      ]);
      expect(map.size).toBe(2);
      expect(map.get(TARGET)).toMatchObject({
        score: 0.72,
        outcome: 'highlySuspect',
      });
      expect(map.get(other)).toMatchObject({
        score: 0.12,
        outcome: 'veryTrusted',
      });
      expect(map.has(expired)).toBe(false);

      const empty = await db.getVerifiedCheaterVerdictsBatch([]);
      expect(empty.size).toBe(0);
    });
  });
});
