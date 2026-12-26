-- =====================================================================
-- Ban Watch alert state: separate pre-existing ban suppression from
-- real ban alerts, and persist first reveal-click state server-side.
-- Migration: 022_ban_watch_alert_state.sql
--
-- Replay-safe at the SQL level? NO — plain ALTER TABLE (same contract
-- as 010/011/021): scripts/migrate-db.ts applies the whole file + the
-- _migrations row in ONE batch transaction, so a crash rolls everything
-- back together and a retry replays cleanly. NEVER RENAME or EDIT this
-- file after it has been applied anywhere.
--
-- DEPLOY ORDER (load-bearing): run `pnpm run db:migrate` BEFORE
-- deploying the application code that reads/writes these columns.
-- Deploying code first triggers loud withSchemaHint 500s on
-- ban_watch_subscriptions queries.
-- =====================================================================

ALTER TABLE ban_watch_subscriptions
  ADD COLUMN preexisting_ban INTEGER NOT NULL DEFAULT 0;

ALTER TABLE ban_watch_subscriptions
  ADD COLUMN revealed_at TEXT;

-- Backfill suppressed pre-existing bans: createBanSubscription passed
-- the exact same ISO timestamp into subscribed_at and notified_at when
-- alreadyBanned=true, whereas banSweep runs asynchronously and always
-- sets notified_at strictly later than subscribed_at.
UPDATE ban_watch_subscriptions
SET preexisting_ban = 1
WHERE notified_at IS NOT NULL
  AND notified_at = subscribed_at;

-- Backfill revealed state from append-only reveal-click history
-- (earliest click timestamp per subscriber x target). Non-matching rows
-- keep NULL.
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

-- =====================================================================
-- ROLLBACK (manual only — NEVER place a down script in this directory):
--
-- SQLite / libSQL >= 3.35 supports DROP COLUMN:
--   ALTER TABLE ban_watch_subscriptions DROP COLUMN revealed_at;
--   ALTER TABLE ban_watch_subscriptions DROP COLUMN preexisting_ban;
--   DELETE FROM _migrations WHERE filename = '022_ban_watch_alert_state.sql';
--
-- (On older SQLite builds without DROP COLUMN, rebuild the table
-- without those two columns inside a single transaction.)
-- =====================================================================
