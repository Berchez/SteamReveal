# Ban Reveal Inbox State & Chronological Timeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist ban-alert reveal state and pre-existing ban suppression in Turso, hide suppressed pre-existing bans from the web inbox, and render revealed ban alerts as normal chronological notifications with player identity and a direct profile link inside `WatchInbox`.

**Architecture:** Migration `022_ban_watch_alert_state.sql` adds `preexisting_ban` and `revealed_at` to `ban_watch_subscriptions` with atomic backfills for existing rows. The Analytics DAL exposes a strict discriminated union (`BanAlertNotification`) that omits `targetSteamId`/`targetNickname` while unrevealed and resolves nickname from `profiles` once revealed, while `POST /api/watch/ban-reveal` atomically records both `revealed_at` and the `ban_watch_reveals` row in one `db.batch()`. `WatchInbox` delegates parsing, badge counting, and 20-item chronological merging to a pure helper (`watchInboxTimeline.ts`), keeping only unrevealed alerts pinned at the top.

**Tech Stack:** TypeScript (strict), Next.js 14 App Router (`runtime = 'nodejs'`), Turso / `@libsql/client` (SQLite), React + `next-intl` (8 locales), Jest + React Testing Library, `pnpm`.

**Spec:** `docs/superpowers/specs/2026-12-26-ban-reveal-inbox-state-design.md`

## Global Constraints

- **Package manager:** `pnpm` only (never `npm`). Single Jest file: `pnpm exec jest --runTestsByPath <file>`.
- **Deploy order:** `022_ban_watch_alert_state.sql` must be applied via `pnpm run db:migrate` BEFORE deploying the new code; never rename or edit the SQL file after applying.
- **Privacy invariant:** `GET /api/watch/notifications` and `listBanAlertsForSubscriber` MUST NEVER include `targetSteamId` or `targetNickname` keys when `revealedAt === null`.
- **i18n parity:** All 8 locales (`en, pt, ru, de, es, fr, uk, pl`) in `messages/*.json` must have identical `Watch` keys, exact `{name}` placeholder in `watchBanAlertRevealedBody`, and no HTML tags.
- **Security:** `POST /api/watch/ban-reveal` keeps POST-only, rate limit, `checkSameOrigin`, `resolveWatchSession`, `Cache-Control: no-store`, and unified `404` on foreign/missing/unnotified/`preexistingBan` rows. `WatchInbox` validates `targetSteamId` with `isSteamId64()` before rendering any `href` or navigating.
- **Verification order:** `pnpm run lint`, `pnpm exec tsc --noEmit`, `pnpm test`.
- **Git boundary:** Do NOT run `git commit`, `git push`, or any history-mutating git command without explicit user permission in the current session — leave changes uncommitted for user review.

## Review Focus

1. **Repeated `POST /api/watch/ban-reveal` on an already-revealed subscription:** `COALESCE(revealed_at, ?)` must preserve the original first `revealed_at` timestamp in SQLite and the route must return that original timestamp on `200` (pinned in Tasks 2 & 3).
2. **Missing, purged, or whitespace-only nickname (`search_id` is `NULL`, originating `profiles` row deleted, or `nickname = '   '`):** `listBanAlertsForSubscriber` must fall back to the newest non-empty `profiles.nickname` for `target_steam_id` and return `null` when none exists so the UI falls back to `targetSteamId` instead of rendering `()` (pinned in Tasks 2, 4 & 5).
3. **Rolling-deploy & hostile payload resilience:** omitted `revealedAt` (`undefined`) from an older API instance must parse as unrevealed (`revealedAt: null`); a revealed row with a non-SteamID64 `targetSteamId` (e.g. `javascript:alert(1)` or `../evil`) must be dropped fail-closed (pinned in Tasks 4 & 5).
4. **Fresh browser / incognito `localStorage` (`banAlertSeen_<steamId>` absent) with revealed ban alerts:** `banUnread` must stay `0`, and opening the inbox must never overwrite `seenMax` with a smaller ID (pinned in Tasks 4 & 5).
5. **Subscriber with no own-profile Watch row (`notifications: []`) and only revealed ban alerts:** `WatchInbox` must render the revealed ban alert in the neutral chronological timeline — NOT the empty state and NOT a red pinned box (pinned in Task 5).

---

### Task 1: Migration `022_ban_watch_alert_state.sql` & `db:smoke` Gate

**Files:**
- Create: `src/lib/analytics/migrations/022_ban_watch_alert_state.sql`
- Modify: `scripts/db-smoke.ts`
- Test: `src/lib/analytics/db.integration.test.ts`

**Interfaces:**
- Consumes: `src/lib/analytics/migrations/012_ban_watch.sql`, `src/lib/analytics/sqlStatements.ts` (`splitSqlStatements`)
- Produces: Columns `ban_watch_subscriptions.preexisting_ban INTEGER NOT NULL DEFAULT 0` and `ban_watch_subscriptions.revealed_at TEXT`; `scripts/db-smoke.ts` `EXPECTED_COLUMNS` entries for both columns.

- [ ] **Step 1: Write failing migration backfill test in `src/lib/analytics/db.integration.test.ts`**

Add a `describe('migration 022_ban_watch_alert_state.sql backfill against real libSQL', ...)` block using a standalone in-memory `@libsql/client` (`createClient({ url: 'file::memory:' })`) that applies `001_init.sql` + `012_ban_watch.sql`, inserts 4 pre-022 `ban_watch_subscriptions` rows plus 2 `ban_watch_reveals` rows, applies `022_ban_watch_alert_state.sql`, and asserts:
- Row A (`subscribed_at === notified_at`, pre-existing ban) → `preexisting_ban === 1`, `revealed_at === null`.
- Row B (`notified_at > subscribed_at`, 2 clicks in `ban_watch_reveals` at `'2026-09-26T19:14:00.000Z'` and `'2026-10-31T10:00:00.000Z'`) → `preexisting_ban === 0`, `revealed_at === '2026-09-26T19:14:00.000Z'` (earliest click).
- Row C (`notified_at > subscribed_at`, 0 clicks in `ban_watch_reveals`) → `preexisting_ban === 0`, `revealed_at === null`.
- Row D (`notified_at === null`, not yet banned) → `preexisting_ban === 0`, `revealed_at === null`.

- [ ] **Step 2: Run the migration backfill test to verify it fails**

Run: `pnpm exec jest --runTestsByPath src/lib/analytics/db.integration.test.ts -t "migration 022_ban_watch_alert_state.sql"`
Expected: FAIL (`ENOENT` reading `022_ban_watch_alert_state.sql`).

- [ ] **Step 3: Create `src/lib/analytics/migrations/022_ban_watch_alert_state.sql` and update `scripts/db-smoke.ts`**

Create `src/lib/analytics/migrations/022_ban_watch_alert_state.sql` with:
- Header comment explaining non-replay-safe `ALTER TABLE` contract, immutability, and deploy order (`pnpm run db:migrate` first).
- `ALTER TABLE ban_watch_subscriptions ADD COLUMN preexisting_ban INTEGER NOT NULL DEFAULT 0;`
- `ALTER TABLE ban_watch_subscriptions ADD COLUMN revealed_at TEXT;`
- Backfill `UPDATE ban_watch_subscriptions SET preexisting_ban = 1 WHERE notified_at IS NOT NULL AND notified_at = subscribed_at;`
- Backfill `UPDATE ban_watch_subscriptions SET revealed_at = (SELECT MIN(r.clicked_at) FROM ban_watch_reveals r WHERE r.subscriber_steam_id = ban_watch_subscriptions.subscriber_steam_id AND r.target_steam_id = ban_watch_subscriptions.target_steam_id) WHERE notified_at IS NOT NULL AND preexisting_ban = 0 AND revealed_at IS NULL;`
- Commented-out manual rollback section at bottom (matching `012_ban_watch.sql` convention).

In `scripts/db-smoke.ts`, append to `EXPECTED_COLUMNS`:
- `{ table: 'ban_watch_subscriptions', column: 'preexisting_ban' }`
- `{ table: 'ban_watch_subscriptions', column: 'revealed_at' }`

- [ ] **Step 4: Run migration backfill test to verify it passes**

Run: `pnpm exec jest --runTestsByPath src/lib/analytics/db.integration.test.ts -t "migration 022_ban_watch_alert_state.sql"`
Expected: PASS.

---

### Task 2: Shared Types & Analytics DAL (`types.ts`, `db.ts`)

**Files:**
- Modify: `src/lib/analytics/types.ts`
- Modify: `src/lib/analytics/db.ts`
- Test: `src/lib/analytics/banWatchDal.test.ts`
- Test: `src/lib/analytics/db.integration.test.ts`

**Interfaces:**
- Consumes: Migration `022_ban_watch_alert_state.sql` columns (`preexisting_ban`, `revealed_at`) from Task 1.
- Produces:
  - `BanWatchSubscription` with `preexistingBan: boolean` and `revealedAt: string | null`
  - `UnrevealedBanAlertNotification` (`{ id: number; subscribedAt: string; notifiedAt: string; revealedAt: null }`)
  - `RevealedBanAlertNotification` (`{ id: number; subscribedAt: string; notifiedAt: string; revealedAt: string; targetSteamId: string; targetNickname: string | null }`)
  - `BanAlertNotification = UnrevealedBanAlertNotification | RevealedBanAlertNotification`
  - `createBanSubscription(subscriberSteamId: string, targetSteamId: string, searchId: string | null, alreadyBanned: boolean): Promise<CreateBanSubscriptionResult>` (writes `preexisting_ban` = `alreadyBanned ? 1 : 0`)
  - `listBanAlertsForSubscriber(subscriberSteamId: string, limit?: number): Promise<BanAlertNotification[]>`
  - `recordBanReveal(subscriptionId: number, subscriberSteamId: string, targetSteamId: string): Promise<{ revealedAt: string }>`

- [ ] **Step 1: Write failing DAL unit tests & real-SQL integration tests**

In `src/lib/analytics/banWatchDal.test.ts`:
- Update `createBanSubscription` assertions to verify `preexisting_ban` arg is `1` when `alreadyBanned = true` and `0` when `alreadyBanned = false`, and mapped `subscription.preexistingBan` / `subscription.revealedAt`.
- Update `listBanAlertsForSubscriber` test to assert:
  - SQL filters `preexisting_ban = 0` and joins `profiles`.
  - Unrevealed row (`revealed_at: null`) maps to `{ id, subscribedAt, notifiedAt, revealedAt: null }` with NO `targetSteamId` or `targetNickname` property.
  - Revealed row (`revealed_at: '2026-02-02T00:00:00.000Z'`, `target_steam_id: TARGET`, `target_nickname: '  FalleN  '`) maps to `{ id, subscribedAt, notifiedAt, revealedAt: '2026-02-02T00:00:00.000Z', targetSteamId: TARGET, targetNickname: 'FalleN' }`.
  - Whitespace-only `target_nickname` (`'   '`) normalizes to `null`.
- Replace `recordBanRevealClick` test with `recordBanReveal(subscriptionId, SUB, TARGET)` asserting one `db.batch()` containing `UPDATE ban_watch_subscriptions SET revealed_at = COALESCE(revealed_at, ?) WHERE id = ? AND subscriber_steam_id = ?` and `INSERT INTO ban_watch_reveals ...`, returning `{ revealedAt }`, and rejecting `subscriptionId <= 0` or invalid SteamID64s.

In `src/lib/analytics/db.integration.test.ts`:
- Load `012_ban_watch.sql`, `013_ban_watch_sweep_index.sql`, `016_profiles_steam_id_index.sql`, and `022_ban_watch_alert_state.sql` in `beforeAll` and clear `ban_watch_reveals`, `ban_watch_subscriptions`, `ban_watch_targets` in `beforeEach`.
- Add `describe('ban-watch alert state against real libSQL', ...)` testing:
  1. `createBanSubscription(..., true)` sets `preexistingBan: true`, `notifiedAt !== null` and is excluded from BOTH `listUnnotifiedBanSubscriptions` AND `listBanAlertsForSubscriber`.
  2. `listBanAlertsForSubscriber` returns unrevealed alerts WITHOUT `targetSteamId`/`targetNickname` keys, and revealed alerts WITH `targetSteamId` + `targetNickname` from originating `search_id`.
  3. Nickname fallback (Review Focus #2): when `ban_watch_subscriptions.search_id` is `NULL` or its originating search was deleted, `listBanAlertsForSubscriber` resolves the newest non-empty `profiles.nickname` for `target_steam_id`; when all profile rows have `NULL`/whitespace nicknames, returns `targetNickname: null`.
  4. `recordBanReveal` (Review Focus #1): first call sets `revealed_at` and appends 1 row to `ban_watch_reveals`; second call later preserves the original `revealed_at` (`COALESCE`) while appending the click row.

- [ ] **Step 2: Run DAL unit & integration tests to verify they fail**

Run: `pnpm exec jest --runTestsByPath src/lib/analytics/banWatchDal.test.ts src/lib/analytics/db.integration.test.ts -t "ban-watch"`
Expected: FAIL (`recordBanReveal` undefined / missing `preexisting_ban` column mapping).

- [ ] **Step 3: Implement type updates in `src/lib/analytics/types.ts` and DAL updates in `src/lib/analytics/db.ts`**

In `src/lib/analytics/types.ts`:
- Add `preexistingBan: boolean` and `revealedAt: string | null` to `BanWatchSubscription`.
- Replace `BanAlertNotification` with `UnrevealedBanAlertNotification | RevealedBanAlertNotification`.

In `src/lib/analytics/db.ts`:
- Update `toBanWatchSubscription` to map `preexistingBan` and `revealedAt`.
- Update `SELECT` lists in `createBanSubscription`, `listUnnotifiedBanSubscriptions`, `getBanSubscription`, `getBanSubscriptionById` to include `preexisting_ban, revealed_at`.
- Update `createBanSubscription` `INSERT` to include `preexisting_ban` (`alreadyBanned ? 1 : 0`).
- Update `listBanAlertsForSubscriber`:
  - Query:
    ```sql
    SELECT
      b.id,
      b.subscribed_at,
      b.notified_at,
      b.revealed_at,
      CASE WHEN b.revealed_at IS NOT NULL THEN b.target_steam_id ELSE NULL END AS target_steam_id,
      CASE
        WHEN b.revealed_at IS NOT NULL THEN COALESCE(
          NULLIF(TRIM(p.nickname), ''),
          (
            SELECT NULLIF(TRIM(p2.nickname), '')
            FROM profiles p2
            JOIN searches s2 ON s2.id = p2.search_id
            WHERE p2.steam_id = b.target_steam_id
              AND p2.nickname IS NOT NULL
              AND TRIM(p2.nickname) <> ''
            ORDER BY s2.searched_at DESC
            LIMIT 1
          )
        )
        ELSE NULL
      END AS target_nickname
    FROM ban_watch_subscriptions b
    LEFT JOIN profiles p
      ON p.search_id = b.search_id AND b.revealed_at IS NOT NULL
    WHERE b.subscriber_steam_id = ?
      AND b.notified_at IS NOT NULL
      AND b.preexisting_ban = 0
    ORDER BY b.notified_at DESC, b.id DESC
    LIMIT ?
    ```
  - Map rows strictly: if `typeof record.revealed_at !== 'string' || record.revealed_at.length === 0`, return `{ id, subscribedAt, notifiedAt, revealedAt: null }`. Otherwise normalize `targetNickname` (`trim` → `null` if empty) and return `{ id, subscribedAt, notifiedAt, revealedAt, targetSteamId, targetNickname }`.
- Replace `recordBanRevealClick` with `recordBanReveal(subscriptionId: number, subscriberSteamId: string, targetSteamId: string): Promise<{ revealedAt: string }>` validating `subscriptionId` (positive int) + both SteamID64s, executing the 2-statement `db.batch()` (`UPDATE ban_watch_subscriptions SET revealed_at = COALESCE(revealed_at, ?) WHERE id = ? AND subscriber_steam_id = ?` + `INSERT INTO ban_watch_reveals ...`), and returning `{ revealedAt: now }`.

- [ ] **Step 4: Run DAL unit & integration tests to verify they pass**

Run: `pnpm exec jest --runTestsByPath src/lib/analytics/banWatchDal.test.ts src/lib/analytics/db.integration.test.ts`
Expected: PASS.

---

### Task 3: Watch API Routes (`ban-reveal` & `notifications`)

**Files:**
- Modify: `src/app/api/watch/ban-reveal/route.ts`
- Test: `src/app/api/watch/ban-reveal/route.test.ts`
- Test: `src/app/api/watch/notifications/route.test.ts`

**Interfaces:**
- Consumes: `getBanSubscriptionById`, `recordBanReveal`, `listBanAlertsForSubscriber` from Task 2.
- Produces:
  - `POST /api/watch/ban-reveal` → `200 { subscriptionId, targetSteamId, notifiedAt, subscribedAt, revealedAt }` (or `404 NOT_FOUND` when missing, foreign, `notifiedAt === null`, or `preexistingBan === true`).
  - `GET /api/watch/notifications` → `200 { ..., banAlerts: BanAlertNotification[] }`.

- [ ] **Step 1: Write failing route unit tests**

In `src/app/api/watch/ban-reveal/route.test.ts`:
- Mock `recordBanReveal` instead of `recordBanRevealClick` (`mockResolvedValue({ revealedAt: '2026-02-02T00:00:00.000Z' })`).
- Update existing `BanWatchSubscription` fixtures with `preexistingBan: false, revealedAt: null`.
- Assert first reveal calls `recordBanReveal(7, STEAM_ID, TARGET)` and returns `200` with `revealedAt: '2026-02-02T00:00:00.000Z'`.
- Assert repeat reveal when `subscription.revealedAt` is already `'2026-02-01T12:00:00.000Z'` (Review Focus #1) returns `revealedAt: '2026-02-01T12:00:00.000Z'` (original timestamp wins over new click time).
- Assert `404` without calling `recordBanReveal` when `subscription.notifiedAt === null` OR `subscription.preexistingBan === true`.
- Assert fail-open: when `recordBanReveal` rejects, route still returns `200` with `targetSteamId` and `revealedAt: subscription.revealedAt` (`null` if never revealed).

In `src/app/api/watch/notifications/route.test.ts`:
- Update existing unrevealed ban-alert fixture with `revealedAt: null`; keep `expect(JSON.stringify(body.banAlerts)).not.toContain('targetSteamId')` and also assert `not.toContain('targetNickname')`.
- Add test returning BOTH an unrevealed alert (`revealedAt: null`) and a revealed alert (`revealedAt: '2026-02-02T00:00:00.000Z', targetSteamId: '76561198000000009', targetNickname: 'PlayerX'`), asserting the revealed item carries `targetSteamId`/`targetNickname` while the unrevealed item omits both.

- [ ] **Step 2: Run route tests to verify they fail**

Run: `pnpm exec jest --runTestsByPath src/app/api/watch/ban-reveal/route.test.ts src/app/api/watch/notifications/route.test.ts`
Expected: FAIL (`recordBanReveal` not used / `preexistingBan` & `notifiedAt === null` not returning 404).

- [ ] **Step 3: Update `src/app/api/watch/ban-reveal/route.ts`**

- Import `recordBanReveal` instead of `recordBanRevealClick`.
- Reject with `404 NOT_FOUND` if `subscription === null || subscription.subscriberSteamId !== steamId || subscription.notifiedAt === null || subscription.preexistingBan`.
- Inside the fail-open `try/catch`, call `const { revealedAt: recordedAt } = await recordBanReveal(subscription.id, steamId, subscription.targetSteamId);` and compute `revealedAt = subscription.revealedAt ?? recordedAt` (fallback `subscription.revealedAt` on catch).
- Include `revealedAt` in the `200` JSON response with `NO_STORE_HEADERS`.

- [ ] **Step 4: Run route tests to verify they pass**

Run: `pnpm exec jest --runTestsByPath src/app/api/watch/ban-reveal/route.test.ts src/app/api/watch/notifications/route.test.ts`
Expected: PASS.

---

### Task 4: Pure Inbox Timeline Helper (`watchInboxTimeline.ts`) & 8-Locale i18n

**Files:**
- Create: `src/app/components/WatchInbox/watchInboxTimeline.ts`
- Test: `src/app/components/WatchInbox/watchInboxTimeline.test.ts`
- Modify: `messages/en.json`, `messages/pt.json`, `messages/es.json`, `messages/fr.json`, `messages/de.json`, `messages/ru.json`, `messages/uk.json`, `messages/pl.json`

**Interfaces:**
- Consumes: `isSteamId64` (`@/lib/steamId`), `BanAlertNotification` shape from Task 2/3.
- Produces (exported from `src/app/components/WatchInbox/watchInboxTimeline.ts`):
  - `InboxNotification` interface (`searchId`, `searchedAt`, `cheaterChecked`, `requesterCountry`)
  - `UnrevealedInboxBanAlert` & `RevealedInboxBanAlert` & `InboxBanAlert` discriminated union
  - `InboxTimelineItem = { kind: 'search'; sortAt: string; item: InboxNotification } | { kind: 'ban_revealed'; sortAt: string; alert: RevealedInboxBanAlert }`
  - `parseInboxBanAlerts(raw: unknown): InboxBanAlert[]`
  - `computeBanUnread(alerts: InboxBanAlert[], seenMax: number, markVisibleAsSeen: boolean): { unread: number; nextSeenMax: number | null }`
  - `buildInboxTimeline(notifications: InboxNotification[], alerts: InboxBanAlert[], limit: number): { unrevealed: UnrevealedInboxBanAlert[]; timeline: InboxTimelineItem[] }`
- Produces (i18n keys under `Watch` in all 8 `messages/*.json`):
  - `watchBanAlertRevealedBody` (contains `{name}`, no HTML tags)
  - `watchBanAlertViewProfile`

- [ ] **Step 1: Write failing unit tests in `src/app/components/WatchInbox/watchInboxTimeline.test.ts`**

Cover:
1. `parseInboxBanAlerts`:
   - Valid unrevealed row (`revealedAt: null`) → `{ id, subscribedAt, notifiedAt, revealedAt: null }` (strips any stray `targetSteamId`/`targetNickname`).
   - Rolling-deploy backwards compat (Review Focus #3): row omitting `revealedAt` (`undefined`) parses as unrevealed (`revealedAt: null`).
   - Valid revealed row (`revealedAt: ISO`, valid 17-digit `targetSteamId`, `targetNickname: '  Nick  '`) → trimmed `targetNickname: 'Nick'`; empty/whitespace/missing `targetNickname` → `null` (Review Focus #2).
   - Hostile/malformed revealed row (Review Focus #3): invalid `targetSteamId` (`'javascript:alert(1)'`, `'../evil'`, missing) is dropped; invalid `id` (`0`, `-1`, `'7'`), empty `notifiedAt`, or non-string non-null `revealedAt` (`123`, `true`) are dropped.
2. `computeBanUnread` (Review Focus #4):
   - Fresh browser (`seenMax = 0`) with only revealed alerts → `{ unread: 0, nextSeenMax: null }`.
   - Mix of unrevealed (ids 5, 8) and revealed (id 12) with `seenMax = 5`, `markVisibleAsSeen = false` → `{ unread: 1, nextSeenMax: null }`.
   - `markVisibleAsSeen = true` with `seenMax = 10` and unrevealed id `4` → `{ unread: 0, nextSeenMax: 10 }` (never regresses `seenMax` downward; or `null` when no unrevealed exceeds `seenMax`).
   - `markVisibleAsSeen = true` with `seenMax = 5` and unrevealed id `8` → `{ unread: 0, nextSeenMax: 8 }`.
3. `buildInboxTimeline`:
   - Keeps unrevealed alerts in `unrevealed` (preserving descending `notifiedAt` / `id` order) and excludes them from `timeline`.
   - Merges `notifications` + revealed alerts into `timeline` sorted descending by `Date.parse(sortAt)` with deterministic tie-breaking (ISO string desc, then `ban_revealed` before `search`).
   - Caps `timeline` at `limit` (e.g. 20 newer searches push a 21st older revealed ban alert out of `timeline`), while `unrevealed` is NOT truncated by `timeline`'s cap.
   - Works when `notifications` is empty and only revealed alerts exist.
4. i18n parity check across all 8 `messages/*.json` (`SUPPORTED_LOCALES`):
   - Every locale defines non-empty `Watch.watchBanAlertRevealedBody` containing `{name}` and no `<` / `>` HTML tags, and non-empty `Watch.watchBanAlertViewProfile`.

- [ ] **Step 2: Run helper & i18n tests to verify they fail**

Run: `pnpm exec jest --runTestsByPath src/app/components/WatchInbox/watchInboxTimeline.test.ts`
Expected: FAIL (module not found / missing i18n keys).

- [ ] **Step 3: Implement `src/app/components/WatchInbox/watchInboxTimeline.ts` and update all 8 `messages/*.json`**

Implement `parseInboxBanAlerts`, `computeBanUnread`, and `buildInboxTimeline` in `src/app/components/WatchInbox/watchInboxTimeline.ts` matching the exact interfaces and rules above (using `isSteamId64` from `@/lib/steamId`).

Add `watchBanAlertRevealedBody` and `watchBanAlertViewProfile` under `Watch` in all 8 files using the exact translations from Spec §5.6:
- `en`: `"A profile you reviewed ({name}) was flagged as banned."` / `"View profile"`
- `pt`: `"Um perfil que você analisou ({name}) foi sinalizado como banido."` / `"Ver perfil"`
- `es`: `"Un perfil que analizaste ({name}) fue marcado como baneado."` / `"Ver perfil"`
- `fr`: `"Un profil que vous avez analysé ({name}) a été signalé comme banni."` / `"Voir le profil"`
- `de`: `"Ein von dir geprüftes Profil ({name}) wurde als gebannt markiert."` / `"Profil ansehen"`
- `ru`: `"Профиль, который вы проверяли ({name}), получил бан."` / `"Открыть профиль"`
- `uk`: `"Профіль, який ви перевіряли ({name}), отримав бан."` / `"Переглянути профіль"`
- `pl`: `"Profil, który sprawdzałeś ({name}), został oznaczony jako zbanowany."` / `"Zobacz profil"`

- [ ] **Step 4: Run helper & i18n tests (plus `notificationText.test.ts`) to verify they pass**

Run: `pnpm exec jest --runTestsByPath src/app/components/WatchInbox/watchInboxTimeline.test.ts src/lib/watch/notificationText.test.ts`
Expected: PASS.

---

### Task 5: `WatchInbox` UI Integration & Full Verification

**Files:**
- Modify: `src/app/components/WatchInbox/WatchInbox.tsx`
- Test: `src/app/components/WatchInbox/WatchInbox.test.tsx`

**Interfaces:**
- Consumes: `parseInboxBanAlerts`, `computeBanUnread`, `buildInboxTimeline`, `InboxNotification`, `InboxBanAlert` from Task 4; `Watch.watchBanAlertRevealedBody` and `Watch.watchBanAlertViewProfile` from Task 4.
- Produces: Updated `WatchInbox` component rendering pinned unrevealed ban alerts above a single chronological 20-item timeline of searches + revealed ban alerts.

- [ ] **Step 1: Write failing component tests in `src/app/components/WatchInbox/WatchInbox.test.tsx`**

Add tests verifying:
1. **Unrevealed stays pinned above newer searches:** 1 unrevealed ban alert (older `notifiedAt`) + 1 newer search → unrevealed red card (`border-red-500/40`) renders first, search card (`border-gray-700`) renders second.
2. **Revealed merges chronologically with neutral card + direct profile link (no POST):** 2 searches (Dec 25, Dec 18) + 1 revealed ban alert (Dec 20, `targetSteamId`, `targetNickname: 'PlayerX'`) → renders in a single list in strict order `[Dec 25 search, Dec 20 revealed ban, Dec 18 search]`, revealed item uses `border-gray-700` (not `border-red-500/40`), displays `watchBanAlertRevealedBody` with `PlayerX`, renders `<a href="/en/player/76561198000000009">` (`watchBanAlertViewProfile`), has NO `watchBanAlertReveal` button, and clicking the link fires ZERO calls to `/api/watch/ban-reveal`.
3. **Null nickname falls back to `targetSteamId` (Review Focus #2):** revealed ban alert with `targetNickname: null` renders `targetSteamId` as `{name}` and links to `/en/player/${targetSteamId}`.
4. **Revealed-only subscriber without Watch row (Review Focus #5):** `notifications: []` + 1 revealed ban alert → renders the revealed alert in the timeline (NOT `watchInboxEmpty`, NOT red border).
5. **Bell badge ignores revealed alerts on fresh `localStorage` (Review Focus #4):** mount fetch with 1 revealed alert and empty `localStorage` → bell `aria-label` reports `0 unread`; adding 1 unrevealed alert reports `1 unread`.
6. **Timeline capped at 20 while unrevealed stays pinned:** 20 newer searches + 1 older revealed ban alert + 1 unrevealed ban alert → unrevealed stays at top, timeline has 20 items (old revealed alert aged off).
7. **Rolling-deploy compat & malformed revealed target (Review Focus #3):** alert omitting `revealedAt` renders as unrevealed; revealed alert with malformed `targetSteamId` (`'not-an-id'`) is dropped.

- [ ] **Step 2: Run `WatchInbox.test.tsx` to verify the new tests fail**

Run: `pnpm exec jest --runTestsByPath src/app/components/WatchInbox/WatchInbox.test.tsx`
Expected: FAIL (revealed alert still rendered in top red section with reveal button and counted as unread).

- [ ] **Step 3: Refactor `src/app/components/WatchInbox/WatchInbox.tsx` to use `watchInboxTimeline.ts`**

- Replace inline `InboxNotification` / `InboxBanAlert` definitions and parsing/badge logic in `applyInboxPayload` with `parseInboxBanAlerts` and `computeBanUnread` (calling `setBanSeenMax(steamId, nextSeenMax)` only when `nextSeenMax !== null`).
- Compute `{ unrevealed, timeline } = useMemo(() => buildInboxTimeline(notifications, banAlerts, NOTIFICATIONS_LIMIT), [notifications, banAlerts])`.
- In `renderPanelBody()`:
  - Pinned unrevealed section: rendered only when `unrevealed.length > 0`, using `className={timeline.length > 0 ? 'mb-3 flex flex-col gap-3' : 'flex flex-col gap-3'}`, keeping exact existing red card (`border-red-500/40`), `watchBanAlertBody`, `<time>`, reveal `<button>`, and per-row error.
  - Chronological timeline section: rendered when `timeline.length > 0` in one `<ul className="flex flex-col gap-3">`:
    - `entry.kind === 'search'`: existing search `<li>` unchanged.
    - `entry.kind === 'ban_revealed'`: `<li key={`ban-${entry.alert.id}`} className="rounded-xl border border-gray-700 p-3">` with `<p className="text-sm text-gray-200">{translator('watchBanAlertRevealedBody', { name: entry.alert.targetNickname ?? entry.alert.targetSteamId })}{' '}<a href={`/${locale}/player/${entry.alert.targetSteamId}`} className="font-bold text-blue-400 underline hover:text-blue-300">{translator('watchBanAlertViewProfile')}</a></p>` and `<time dateTime={entry.alert.notifiedAt} className="mt-1 block text-xs font-bold text-purple-300">{formatSearchedAt(entry.alert.notifiedAt)}</time>`.
  - Empty state: rendered only when `unrevealed.length === 0 && timeline.length === 0`.

- [ ] **Step 4: Run `WatchInbox.test.tsx` to verify it passes**

Run: `pnpm exec jest --runTestsByPath src/app/components/WatchInbox/WatchInbox.test.tsx`
Expected: PASS.

- [ ] **Step 5: Run full verification suite**

Run:
1. `pnpm run lint` → Expected: 0 errors, 0 warnings.
2. `pnpm exec tsc --noEmit` → Expected: exit 0, no type errors.
3. `pnpm test` → Expected: all Jest suites PASS.

*(Post-implementation deployment note for user: run `pnpm run db:migrate` against Turso and verify `pnpm run db:smoke` passes BEFORE deploying the new app build to production. Do NOT run `git commit` or `git push` unless explicitly instructed.)*
