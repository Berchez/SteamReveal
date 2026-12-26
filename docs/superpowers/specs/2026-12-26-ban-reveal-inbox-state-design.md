# Ban Reveal Inbox State & Chronological Timeline — Design Document

**Date:** 2026-12-26
**Status:** Approved (implementation plan ready)
**Scope:** Full-stack fix across Turso schema (`022`), Analytics DAL, Watch API routes (`notifications`, `ban-reveal`), `WatchInbox` UI, i18n (8 locales), and `db:smoke`.

---

## 1. Intent & Why

Users who review a Steam profile's cheater report while signed in are automatically subscribed to Ban Reveal (`ban_watch_subscriptions`). When the bot later detects a new Steam ban, an alert appears in the Watch Notification Center (`WatchInbox`).

Today, four interlocking defects make that experience look broken and corrupt click-through instrumentation:

1. **Unconditional pinning above all normal notifications:** `WatchInbox.tsx` renders all `banAlerts` in a separate `<ul>` unconditionally above `notifications`, ignoring both reveal state and chronology (`notifiedAt` vs `searchedAt`). A 3-month-old ban alert stays permanently pinned at position #1 above newer profile-search notifications.
2. **No persisted revealed state:** `POST /api/watch/ban-reveal` logs to append-only `ban_watch_reveals` and navigates to the target profile, but never marks the subscription as revealed and never returns reveal state from `GET /api/watch/notifications`. Reopening the site renders the exact same red mystery card ("A profile you reviewed was flagged as banned") and "View banned profile" button at #1, tempting accidental repeat clicks (verified in production Turso: 7 of 8 rows in `ban_watch_reveals` were repeat clicks on the same 3-month-old subscription).
3. **Overloaded `notified_at` leaks pre-existing bans into the web inbox:** `createBanSubscription(..., alreadyBanned=true)` sets `notified_at = subscribed_at` to prevent `banSweep` from firing a chat ping for a profile that was already banned when analyzed. However, `listBanAlertsForSubscriber` queries `WHERE notified_at IS NOT NULL`, leaking suppressed pre-existing bans directly into the web inbox (verified in production Turso: subscription `id=2` has `notified_at = subscribed_at` and zero `watch_events`, yet surfaces as a ban alert).
4. **Browser-only unread watermark ignores server-side reveals:** `WatchInbox` tracks `banAlertSeen_<steamId>` solely in `localStorage`, so signing in on a second browser or incognito session relights the bell badge for old already-revealed alerts.

Fixing all four gives users a calm, predictable notification center where unrevealed ban alerts demand attention at the top, and once clicked, become normal chronological notifications that name the banned player, link directly to their profile, and naturally sink as newer notifications arrive.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Persist reveal state server-side** (`ban_watch_subscriptions.revealed_at`) when a subscriber clicks through `POST /api/watch/ban-reveal`, and backfill existing production rows from `ban_watch_reveals`.
- **Separate pre-existing ban suppression from genuine ban alerts** (`ban_watch_subscriptions.preexisting_ban`), preventing already-banned profiles from ever leaking into the web inbox, and backfill existing production rows where `notified_at = subscribed_at`.
- **Two-tier inbox layout in `WatchInbox`:**
  - **Unrevealed ban alerts** (`revealedAt === null`) stay highlighted at the top (red border, generic mystery copy, "View banned profile" button calling `POST /api/watch/ban-reveal`).
  - **Revealed ban alerts** (`revealedAt !== null`) leave the pinned top section and merge into a **single chronological timeline** alongside profile-search notifications, sorted newest-first (`notifiedAt` / `searchedAt`), with neutral styling (`border-gray-700`), displaying who the banned player was (nickname with SteamID64 fallback) and a direct `<a href>` link to `/${locale}/player/${targetSteamId}`.
- **Eliminate accidental repeat reveal POSTs:** clicking an already-revealed ban alert's link navigates directly without calling `POST /api/watch/ban-reveal`, keeping `ban_watch_reveals` clean for Phase-1 monetization instrumentation.
- **Cross-device clean bell badge:** only unrevealed ban alerts can increment `banUnread`.
- **Keep `db:smoke` aligned:** assert both new columns (`preexisting_ban`, `revealed_at`) so a skipped migration fails pre-push loudly.

### Non-Goals
- **No monetization paywall or reveal gating** (still Phase 1 instrumentation — auth remains "caller owns subscription").
- **No unsubscribe / dismiss / delete button** for ban alerts (Phase 1 has no unsubscribe UI).
- **No changes to `banSweep` or `banAlertPoller` behavior:** `banSweep` continues querying `notified_at IS NULL`, which still excludes `alreadyBanned` rows because `createBanSubscription` keeps setting `notified_at = now` alongside `preexisting_ban = 1`.
- **No live Steam API lookup during `GET /api/watch/notifications`:** target nicknames come solely from existing Turso `profiles` data (zero added latency, zero Steam rate-limit exposure, zero failure coupling).
- **No "Load more" pagination** in `WatchInbox`: the dropdown stays a bounded latest-20 popover.
- **No changes to `ban_watch_reveals` table schema** or retroactive deletion of historical rows in `ban_watch_reveals`.

### Anti-Goals (Failure Conditions Even If Code "Works")
- **Leaking `targetSteamId` or `targetNickname` for unrevealed alerts:** `GET /api/watch/notifications` MUST NEVER serialize `targetSteamId` or `targetNickname` when `revealedAt === null`. Breaking this invalidates Phase-1 reveal-click instrumentation.
- **Non-monotonic timestamps in the timeline:** sorting revealed alerts by `revealedAt` while displaying `notifiedAt` would show older dates above newer ones. The timeline MUST sort by the displayed event timestamp (`notifiedAt` vs `searchedAt`).
- **Breaking rolling deploys:** an old API response omitting `revealedAt` (`undefined`) MUST be parsed by the new frontend as unrevealed (`revealedAt: null`), not dropped.
- **Allowing `POST /api/watch/ban-reveal` to disclose un-notified or suppressed (`preexistingBan`) subscriptions:** those rows must answer `404 NOT_FOUND` identically to missing/foreign rows.
- **Partial i18n rollout:** all 8 locales (`en, pt, ru, de, es, fr, uk, pl`) must have identical key sets and ICU placeholders.

---

## 3. Constraints

- **Deploy order (load-bearing):** Migration `022_ban_watch_alert_state.sql` MUST be applied to Turso via `pnpm run db:migrate` **before** deploying the new application code (same contract as migrations `012`, `014`, `020`, `021`). Deploying code first triggers `withSchemaHint` 500s on `ban_watch_subscriptions` queries.
- **Migration immutability:** `022_ban_watch_alert_state.sql` must never be renamed or edited after being applied (`scripts/migrate-db.ts` keys `_migrations` on filename with no checksums).
- **Package manager:** `pnpm` only (never `npm`).
- **Verification gates:** `pnpm run lint`, `pnpm exec tsc --noEmit`, `pnpm test` (Jest), and `pnpm run db:smoke` (once migration 022 is applied) must pass.
- **Security & privacy:**
  - `ban-reveal` remains POST-only, Origin CSRF-checked (`checkSameOrigin`), per-IP rate-limited, session-authenticated (`resolveWatchSession`), `Cache-Control: no-store`.
  - `WatchInbox` validates `targetSteamId` with `isSteamId64()` before rendering any `href` or navigating.
  - No secrets in logs or responses.
- **i18n parity:** `messages/{en,pt,ru,de,es,fr,uk,pl}.json` must all include the new `Watch.*` keys with matching `{name}` ICU placeholder.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **Option 1: Server-persisted `revealed_at` + `preexisting_ban`, unrevealed pinned at top, revealed merged into chronological timeline with identity & direct link** | Migration `022` adds `preexisting_ban` and `revealed_at` with atomic backfill. Unrevealed alerts stay generic & pinned at top; once clicked, they join the single chronological timeline (newest-first, capped at 20), showing player nickname (or SteamID fallback) + direct profile link. | Requires 1 clean SQL migration (`022`) run before deploy. Permanently solves all 4 root causes, works across devices/browsers, keeps Phase-1 click-through privacy intact, stops repeat-click instrumentation pollution, and matches user's mental model of a normal notification. | **Chosen by user** |
| **Option 2: Revealed alerts disappear from inbox (or move to a separate collapsed "History" tab)** | Same migration `022`, but once revealed an alert leaves the main notification list. | Hides past ban alerts from the main chronological stream; user explicitly prefers revealed alerts to remain visible as normal notifications that naturally move down as newer ones arrive, with direct access back to the banned profile. | Rejected |
| **Option 3: Client-side `localStorage` hide/demote only (no migration)** | Store revealed IDs in `localStorage` and sort client-side. | Fails across browsers/incognito, cannot backfill past production reveals, cannot safely show player nickname/link without server disclosure, and does NOT fix the `preexisting_ban` leak (`id=2` in prod). | Rejected |

---

## 5. Detailed Design

### 5.1 Database Migration (`src/lib/analytics/migrations/022_ban_watch_alert_state.sql`)

Single forward migration file executed atomically in one `db.batch()` transaction by `scripts/migrate-db.ts`:

```sql
ALTER TABLE ban_watch_subscriptions
  ADD COLUMN preexisting_ban INTEGER NOT NULL DEFAULT 0;

ALTER TABLE ban_watch_subscriptions
  ADD COLUMN revealed_at TEXT;

-- Backfill suppressed pre-existing bans: createBanSubscription passed the
-- exact same ISO timestamp into subscribed_at and notified_at when
-- alreadyBanned=true, whereas banSweep runs asynchronously and always sets
-- notified_at strictly later than subscribed_at.
UPDATE ban_watch_subscriptions
SET preexisting_ban = 1
WHERE notified_at IS NOT NULL
  AND notified_at = subscribed_at;

-- Backfill revealed state from append-only reveal-click history (earliest
-- click timestamp per subscriber x target). Non-matching rows keep NULL.
UPDATE ban_watch_subscriptions
SET revealed_at = (
  SELECT MIN(r.clicked_at)
  FROM ban_watch_reveals r
  WHERE r.subscriber_steam_id = ban_watch_subscriptions.subscriber_steam_id
    AND r.target_steam_id = ban_watch_subscriptions.target_steam_id
)
WHERE notified_at IS NOT NULL
  AND preexisting_ban = 0
  AND revealed_at IS NULL;
```

**Production verification against live Turso snapshot (2026-12-26):**
- Subscription `id=2` (`notified_at = subscribed_at`, zero `watch_events`) → `preexisting_ban = 1`, `revealed_at = NULL` → immediately excluded from inbox.
- Subscription `id=3` (`notified_at > subscribed_at`, 8 rows in `ban_watch_reveals`) → `preexisting_ban = 0`, `revealed_at = '2026-09-26T19:14:...'` (earliest click) → immediately transitions from pinned mystery card to revealed chronological notification.

**Smoke gate (`scripts/db-smoke.ts`):**
Append two entries to `EXPECTED_COLUMNS`:
- `{ table: 'ban_watch_subscriptions', column: 'preexisting_ban' }`
- `{ table: 'ban_watch_subscriptions', column: 'revealed_at' }`

*(Builder note: keep the commented-out manual rollback instructions in `022_ban_watch_alert_state.sql` matching project convention, noting SQLite `DROP COLUMN` support or table rebuild caveat.)*

---

### 5.2 Shared Types (`src/lib/analytics/types.ts`)

1. Extend `BanWatchSubscription`:
   ```ts
   export interface BanWatchSubscription {
     id: number;
     subscriberSteamId: string;
     targetSteamId: string;
     searchId: string | null;
     subscribedAt: string;
     notifiedAt: string | null;
     /** True when target was already banned at subscribe time (never alerts). */
     preexistingBan: boolean;
     /** First reveal-click timestamp (ISO-8601), null until subscriber clicks reveal. */
     revealedAt: string | null;
   }
   ```
2. Convert `BanAlertNotification` to a strict discriminated union so unrevealed rows can never carry identifying fields:
   ```ts
   export interface UnrevealedBanAlertNotification {
     id: number;
     subscribedAt: string;
     notifiedAt: string;
     revealedAt: null;
   }

   export interface RevealedBanAlertNotification {
     id: number;
     subscribedAt: string;
     notifiedAt: string;
     revealedAt: string;
     targetSteamId: string;
     /** Best-effort nickname from profiles (null when unavailable). */
     targetNickname: string | null;
   }

   export type BanAlertNotification =
     | UnrevealedBanAlertNotification
     | RevealedBanAlertNotification;
   ```

---

### 5.3 Analytics DAL (`src/lib/analytics/db.ts`)

1. **`toBanWatchSubscription(row)`**: map `preexistingBan: Number(row.preexisting_ban ?? 0) === 1` and `revealedAt: typeof row.revealed_at === 'string' ? row.revealed_at : null`.
2. **All `SELECT`s returning `BanWatchSubscription`** (`createBanSubscription`, `listUnnotifiedBanSubscriptions`, `getBanSubscription`, `getBanSubscriptionById`): add `preexisting_ban, revealed_at` to the column projection.
3. **`createBanSubscription(subscriberSteamId, targetSteamId, searchId, alreadyBanned)`**:
   - Insert `preexisting_ban` as `alreadyBanned ? 1 : 0` alongside `notified_at = alreadyBanned ? now : null`.
   - Keeping `notified_at` non-null preserves `listUnnotifiedBanSubscriptions` (`WHERE notified_at IS NULL`) and `enqueueBanAlertForSubscription` (`WHERE id = ? AND notified_at IS NULL`) without touching the bot sweeper.
4. **`listBanAlertsForSubscriber(subscriberSteamId, limit = 50)`**:
   - Filters `WHERE b.subscriber_steam_id = ? AND b.notified_at IS NOT NULL AND b.preexisting_ban = 0`.
   - Orders `ORDER BY b.notified_at DESC, b.id DESC LIMIT ?`.
   - Resolves `target_steam_id` and `target_nickname` **only when `b.revealed_at IS NOT NULL`**:
     - `LEFT JOIN profiles p ON p.search_id = b.search_id AND b.revealed_at IS NOT NULL` (PK lookup on `profiles.search_id`).
     - Fallback when `p.nickname` is NULL/empty (e.g. `b.search_id` is NULL or the originating search was removed by `delete-searches.ts`): correlated subquery selecting the newest non-empty `p2.nickname` for `p2.steam_id = b.target_steam_id` joined with `searches s2 ON s2.id = p2.search_id ORDER BY s2.searched_at DESC LIMIT 1` (backed by `016_profiles_steam_id_index.sql`).
     - In JS mapping:
       - If `revealedAt === null`: return `{ id, subscribedAt, notifiedAt, revealedAt: null }` (**no** `targetSteamId` or `targetNickname` keys on the object).
       - If `revealedAt !== null`: trim `targetNickname` and normalize empty strings to `null`; return `{ id, subscribedAt, notifiedAt, revealedAt, targetSteamId, targetNickname }`.
5. **`recordBanReveal(subscriptionId, subscriberSteamId, targetSteamId)`** (replaces standalone `recordBanRevealClick` on the reveal route; keep `recordBanRevealClick` removed or delegated cleanly — nothing outside `ban-reveal/route.ts` and `banWatchDal.test.ts` calls it):
   - Validates `subscriptionId` (positive integer), `assertSteamId64(subscriberSteamId)`, `assertSteamId64(targetSteamId)`.
   - Uses a single timestamp `const now = new Date().toISOString()` and one atomic `db.batch()`:
     1. `UPDATE ban_watch_subscriptions SET revealed_at = COALESCE(revealed_at, ?) WHERE id = ? AND subscriber_steam_id = ?`
     2. `INSERT INTO ban_watch_reveals (subscriber_steam_id, target_steam_id, clicked_at) VALUES (?, ?, ?)`
   - Returns `{ revealedAt: now }` (or `string` — the route returns `subscription.revealedAt ?? now` so the first reveal timestamp is always authoritative).
   - `COALESCE(revealed_at, ?)` makes repeated API calls idempotent on `revealed_at` (never overwrites the first reveal timestamp) while keeping `ban_watch_reveals` append-only.

---

### 5.4 API Routes

#### `POST /api/watch/ban-reveal` (`src/app/api/watch/ban-reveal/route.ts`)
- Keep existing guards: method check (405), rate limit (429), `checkSameOrigin` (403), `resolveWatchSession` (401/500), positive integer `subscriptionId` (400).
- Tighten authorization gate on the fetched `subscription`:
  ```ts
  if (
    subscription === null ||
    subscription.subscriberSteamId !== steamId ||
    subscription.notifiedAt === null ||
    subscription.preexistingBan
  ) {
    return errorResponse('Subscription not found.', 404, 'NOT_FOUND');
  }
  ```
  *(My call: unify all four rejection cases into one identical `404 NOT_FOUND` so callers cannot probe whether an ID belongs to another user, is un-notified, or was suppressed as a pre-existing ban.)*
- Call `await recordBanReveal(subscription.id, steamId, subscription.targetSteamId)` inside the existing fail-open `try/catch` (loud `logRouteError('banReveal:clickLog', error, { steamId, subscriptionId })` on failure, still returning 200 so a transient write error never blocks the user from viewing the banned profile).
- Return `200` with `Cache-Control: no-store`:
  ```json
  {
    "subscriptionId": 7,
    "targetSteamId": "76561198000000009",
    "notifiedAt": "2026-09-26T19:11:04.735Z",
    "subscribedAt": "2026-09-26T19:11:04.284Z",
    "revealedAt": "2026-12-26T15:00:00.000Z"
  }
  ```
  where `revealedAt` is `subscription.revealedAt ?? recordedAt` (falls back to `null` if the fail-open write threw and `subscription.revealedAt` was null).

#### `GET /api/watch/notifications` (`src/app/api/watch/notifications/route.ts`)
- No query-parameter changes and no breaking response-envelope changes: continues returning `{ steamId, notifications, unreadCount, monthlyCount, antiLoopToken, banAlerts }`.
- `banAlerts` now carries the discriminated union items from `listBanAlertsForSubscriber(steamId)`.
- Preserves the carve-out: subscribers with no own-profile `watched_profiles` row still receive `banAlerts` (both unrevealed and revealed).
- Preserves fail-open degradation: a `listBanAlertsForSubscriber` failure logs loudly and degrades to `[]`.

---

### 5.5 Frontend (`src/app/components/WatchInbox/WatchInbox.tsx`)

#### Client Parsing (`applyInboxPayload`)
Parse each element of `body.banAlerts` into a discriminated union `InboxBanAlert`:
- Require positive integer `id` and non-empty string `notifiedAt`.
- `subscribedAt`: string if present, else `notifiedAt`.
- `revealedAt`:
  - If `row.revealedAt === null || row.revealedAt === undefined` (rolling-deploy backwards compatibility): treat as **unrevealed** (`revealedAt: null`). Ignore any stray target fields.
  - If `typeof row.revealedAt === 'string' && row.revealedAt.length > 0`:
    - Validate `typeof row.targetSteamId === 'string' && isSteamId64(row.targetSteamId)`. If invalid, **drop the row** (fail closed — never render a crafted href).
    - `targetNickname`: non-empty trimmed string if `typeof row.targetNickname === 'string' && row.targetNickname.trim().length > 0`, else `null`.
    - Store as **revealed** (`{ id, subscribedAt, notifiedAt, revealedAt, targetSteamId, targetNickname }`).
  - Any other non-null/non-string `revealedAt` type: drop the row.

#### Bell Badge (`banUnread`)
- Filter `unrevealedBans = parsedBans.filter((a) => a.revealedAt === null)`.
- `seenMax = getBanSeenMax(steamId)`.
- `maxUnrevealed = unrevealedBans.reduce((max, a) => Math.max(max, a.id), 0)`.
- If `markVisibleAsSeen`:
  - `if (maxUnrevealed > 0) setBanSeenMax(steamId, Math.max(seenMax, maxUnrevealed));`
  - `setBanUnread(0);`
- Else (mount fetch):
  - `setBanUnread(unrevealedBans.filter((a) => a.id > seenMax).length);`
- **Effect:** revealed ban alerts NEVER contribute to `banUnread`, even on a fresh browser/incognito with empty `localStorage`.

#### Two-Tier Panel Layout & Unified Chronological Timeline
Split `banAlerts` into:
1. **`unrevealedBanAlerts`** (`alert.revealedAt === null`):
   - Rendered at the **top** in `<ul className="mb-3 flex flex-col gap-3">` (omitted completely when empty, and when timeline below is empty omit `mb-3`).
   - Exact same prominent visual design as today: `border-red-500/40`, `watchBanAlertBody`, `<time dateTime={alert.notifiedAt}>`, and button (`watchBanAlertReveal` / `watchBanAlertLoading`) calling `handleReveal(alert.id)` + per-row `watchBanAlertError`.
2. **`timelineItems`** (unified chronological list):
   - Merge every search item (`{ kind: 'search', sortAt: item.searchedAt, item }`) with every revealed ban alert (`{ kind: 'ban_revealed', sortAt: alert.notifiedAt, alert }`).
   - Sort descending by parsed timestamp (`Date.parse(b.sortAt) - Date.parse(a.sortAt)`). Deterministic tie-breaker when timestamps are equal or unparseable: ISO string descending (`b.sortAt.localeCompare(a.sortAt)`), then `'ban_revealed'` before `'search'` (or stable key order).
   - **Window cap (my call):** slice the merged timeline to `NOTIFICATIONS_LIMIT` (`20`) items (`.slice(0, NOTIFICATIONS_LIMIT)`).
     - *Rationale:* matches the user's mental model that a revealed ban alert behaves identically to a normal notification — moving down one slot per newer notification and eventually aging off past the 20-item dropdown window, preventing 50 historical revealed ban alerts from bloating the popover. Users with fewer than 20 newer searches (or zero own-profile searches) see their revealed ban alerts in exact chronological position.
   - Render all `timelineItems` inside a single `<ul className="flex flex-col gap-3">`:
     - **`kind === 'search'`**: unchanged (`key={item.searchId}`, `border-gray-700`, `NotifyItemText`, optional `watchInboxCheaterChecked`, `<time>` + country name).
     - **`kind === 'ban_revealed'`**:
       - `key={`ban-${alert.id}`}`
       - Neutral card styling matching normal notifications: `rounded-xl border border-gray-700 p-3` (no red border).
       - Display name: `alert.targetNickname ?? alert.targetSteamId`.
       - Text: `<p className="text-sm text-gray-200">{translator('watchBanAlertRevealedBody', { name: displayName })}{' '}<a href={`/${locale}/player/${alert.targetSteamId}`} className="font-bold text-blue-400 underline hover:text-blue-300">{translator('watchBanAlertViewProfile')}</a></p>`
       - Timestamp: `<time dateTime={alert.notifiedAt} className="mt-1 block text-xs font-bold text-purple-300">{formatSearchedAt(alert.notifiedAt)}</time>`
       - **Direct link (`<a href>`), same-tab** (my call: matches the existing reveal navigation and lets users Ctrl/middle-click for a new tab; does NOT fire `POST /api/watch/ban-reveal`).
3. **Empty state**: shown only when `unrevealedBanAlerts.length === 0 && timelineItems.length === 0` (same semantics as today when `notifications.length === 0 && banAlerts.length === 0`).

**Text sketch of the panel with 1 unrevealed ban alert, 2 searches, and 1 older revealed ban alert:**
```text
┌────────────────────────────────────────────────────────┐
│ Notifications                       2 searches this mo │
├────────────────────────────────────────────────────────┤
│ ┌────────────────────────────────────────────────────┐ │  ← Unrevealed (red border, pinned #1)
│ │ A profile you reviewed was flagged as banned.      │ │
│ │ Dec 26, 2026, 10:15 AM                             │ │
│ │ [ View banned profile ]   (POST /api/watch/ban-reveal)
│ └────────────────────────────────────────────────────┘ │
│                                                        │
│ ┌────────────────────────────────────────────────────┐ │  ← Normal search (neutral border, Dec 25)
│ │ Someone from 🇧🇷 viewed your profile on Dec 25...   │ │
│ │ Dec 25, 2026, 8:40 PM · Brazil                     │ │
│ └────────────────────────────────────────────────────┘ │
│ ┌────────────────────────────────────────────────────┐ │  ← Revealed ban alert (neutral border, Dec 20)
│ │ A profile you reviewed (PlayerX) was flagged as    │ │
│ │ banned. View profile                               │ │  ← Plain <a href="/en/player/7656...">
│ │ Dec 20, 2026, 3:12 PM                              │ │
│ └────────────────────────────────────────────────────┘ │
│ ┌────────────────────────────────────────────────────┐ │  ← Older search (neutral border, Dec 18)
│ │ Someone viewed your profile on Dec 18...           │ │
│ │ Dec 18, 2026, 6:05 PM                              │ │
│ └────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────┘
```

#### Post-Reveal Client State Update (`handleReveal`)
- Before assigning `window.location.href = ...`, we do not need complex optimistic merging because full navigation remounts `WatchInbox` cleanly, and if the user returns via browser back / bfcache, reopening the panel triggers `fetchNotifications(true)` which fetches the persisted revealed state from Turso.

---

### 5.6 Internationalization (`messages/{en,pt,ru,de,es,fr,uk,pl}.json`)

Add two new keys under `Watch` across all 8 locale files (every locale must include `{name}` in `watchBanAlertRevealedBody` and no HTML tags):

| Locale | `watchBanAlertRevealedBody` | `watchBanAlertViewProfile` |
|---|---|---|
| `en` | `A profile you reviewed ({name}) was flagged as banned.` | `View profile` |
| `pt` | `Um perfil que você analisou ({name}) foi sinalizado como banido.` | `Ver perfil` |
| `es` | `Un perfil que analizaste ({name}) fue marcado como baneado.` | `Ver perfil` |
| `fr` | `Un profil que vous avez analysé ({name}) a été signalé comme banni.` | `Voir le profil` |
| `de` | `Ein von dir geprüftes Profil ({name}) wurde als gebannt markiert.` | `Profil ansehen` |
| `ru` | `Профиль, который вы проверяли ({name}), получил бан.` | `Открыть профиль` |
| `uk` | `Профіль, який ви перевіряли ({name}), отримав бан.` | `Переглянути профіль` |
| `pl` | `Profil, który sprawdzałeś ({name}), został oznaczony jako zbanowany.` | `Zobacz profil` |

---

## 6. Verification & Testing Strategy

1. **SQLite Integration Tests (`src/lib/analytics/db.integration.test.ts`):**
   - Apply all migrations including `022_ban_watch_alert_state.sql` against an in-memory SQLite DB.
   - Verify backfill on pre-022 data:
     - Row with `notified_at = subscribed_at` → backfilled `preexisting_ban = 1` → excluded from `listBanAlertsForSubscriber`.
     - Row with `notified_at > subscribed_at` and multiple `ban_watch_reveals` rows → backfilled `revealed_at = MIN(clicked_at)`, `preexisting_ban = 0` → returned as revealed with `targetSteamId` + `targetNickname`.
     - Row with `notified_at > subscribed_at` and zero `ban_watch_reveals` rows → `revealed_at = NULL`, `preexisting_ban = 0` → returned WITHOUT `targetSteamId` or `targetNickname`.
   - Verify nickname fallback: when `ban_watch_subscriptions.search_id` is NULL or its originating `profiles` row was deleted, `listBanAlertsForSubscriber` falls back to the newest non-empty `profiles.nickname` for `target_steam_id`, and returns `null` when no profile row has a nickname.
   - Verify `recordBanReveal`: atomically sets `revealed_at` (preserving the first timestamp on repeated calls via `COALESCE`) AND inserts into `ban_watch_reveals`.
2. **DAL Unit Tests (`src/lib/analytics/banWatchDal.test.ts`):**
   - `createBanSubscription(..., true)` writes `preexisting_ban = 1` and `notified_at = now`.
   - `createBanSubscription(..., false)` writes `preexisting_ban = 0` and `notified_at = null`.
   - `listBanAlertsForSubscriber` filters `preexisting_ban = 0` and maps both discriminated-union variants without leaking `targetSteamId`/`targetNickname` on unrevealed rows.
   - `recordBanReveal` runs atomic batch and validates inputs.
3. **Route Unit Tests:**
   - `src/app/api/watch/ban-reveal/route.test.ts`:
     - Returns `404` when `subscription.notifiedAt === null` or `subscription.preexistingBan === true` (without calling `recordBanReveal`).
     - Calls `recordBanReveal(subscription.id, steamId, subscription.targetSteamId)` and returns `revealedAt` on 200.
     - Keeps fail-open behavior (logs loudly, still returns 200) if `recordBanReveal` rejects.
   - `src/app/api/watch/notifications/route.test.ts`:
     - Unrevealed ban alert never serializes `targetSteamId` or `targetNickname`.
     - Revealed ban alert serializes `revealedAt`, `targetSteamId`, and `targetNickname`.
4. **UI Component Tests (`src/app/components/WatchInbox/WatchInbox.test.tsx`):**
   - Unrevealed ban alert renders at top with red border (`border-red-500/40`) and "View banned profile" button above newer searches.
   - Revealed ban alert leaves the top section, merges chronologically with searches by `notifiedAt` vs `searchedAt`, uses neutral border (`border-gray-700`), shows nickname (and falls back to `targetSteamId` when nickname is `null`), renders a direct `<a href="/en/player/...">` link, and clicking it does NOT call `POST /api/watch/ban-reveal`.
   - Merged timeline caps at `NOTIFICATIONS_LIMIT` (20) while keeping unrevealed alerts pinned above.
   - Bell badge (`banUnread`) ignores revealed alerts even when `localStorage` is empty, and counts only unrevealed alerts above `seenMax`.
   - Backwards compatibility: payload omitting `revealedAt` (`undefined`) renders safely as unrevealed.
   - Defense in depth: revealed payload with malformed `targetSteamId` is dropped (never renders a broken/crafted link).
5. **i18n Parity & Full Repo Gates:**
   - Verify all 8 `messages/*.json` files have identical keys and `{name}` placeholder under `Watch.watchBanAlertRevealedBody`.
   - `pnpm run lint`, `pnpm exec tsc --noEmit`, `pnpm test`.
   - Before production deployment: run `pnpm run db:migrate` against Turso, then `pnpm run db:smoke`.

---

## 7. What's Left to the Builder

- Exact helper extraction (e.g., whether to extract the timeline merge/sort + `InboxBanAlert` parser into a small pure helper file next to `WatchInbox.tsx` for clean unit-testability, or keep them inline in `WatchInbox.tsx`).
- Exact Tailwind spacing tweaks when `unrevealedBanAlerts` is non-empty and `timelineItems` is empty (avoiding trailing `mb-3` margin).
- Updating existing test mock fixtures (`BanWatchSubscription` objects in `ban-reveal/route.test.ts`, `banWatchDal.test.ts`, `banWatchSubscribe.test.ts`) to include `preexistingBan` and `revealedAt`.
- Choosing whether `recordBanRevealClick` is replaced outright by `recordBanReveal` or kept as a deprecated wrapper (only 2 call sites exist in the repo: `ban-reveal/route.ts` and `banWatchDal.test.ts`).
