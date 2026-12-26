-- =====================================================================
-- Server-verified public cheater verdicts for dynamic OG cards and
-- search metadata. Written EXCLUSIVELY by POST /api/getCheaterProbability
-- (never by the unauthenticated analytics write routes), preventing
-- spoofed public labels on Discord/WhatsApp/X/Google previews.
-- Migration: 023_player_cheater_verdicts.sql
--
-- Idempotent via CREATE TABLE IF NOT EXISTS + _migrations tracking.
-- NEVER RENAME or EDIT this file after it has been applied anywhere.
-- Apply with `pnpm run db:migrate` BEFORE deploying new code.
-- =====================================================================

CREATE TABLE IF NOT EXISTS player_cheater_verdicts (
  steam_id    TEXT PRIMARY KEY,   -- SteamID64 (/^\d{17}$/, enforced in DAL)
  score       REAL NOT NULL,      -- 0..1 server-computed cheater probability
  computed_at TEXT NOT NULL       -- ISO-8601 UTC timestamp
);

-- =====================================================================
-- ROLLBACK (manual only — NEVER place a down script in this directory):
--
--   DROP TABLE IF EXISTS player_cheater_verdicts;
--   DELETE FROM _migrations WHERE filename = '023_player_cheater_verdicts.sql';
-- =====================================================================
