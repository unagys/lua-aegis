-- =========================================================
-- 031_scripts_scheduled_restart.sql
-- =========================================================
-- additive migration: add nullable cols for the script-level scheduled restart so the schedule
-- survives even when there are zero active sessions. per-session metadata.kick_at remains the
-- runtime enforcement mechanism (heartbeat reads it), but the script row is the dashboard's
-- source of truth for "what's scheduled" + visible to the owner regardless of session count.
--
-- safe to re-run (IF NOT EXISTS guards).

ALTER TABLE scripts
  ADD COLUMN IF NOT EXISTS scheduled_restart_at  BIGINT NULL,
  ADD COLUMN IF NOT EXISTS scheduled_restart_key TEXT   NULL;

-- partial index — most rows have NULL, so index only the rare scheduled ones. cheap, useful
-- for cron sweeps that look for elapsed schedules to clean up.
CREATE INDEX IF NOT EXISTS idx_scripts_scheduled_restart
  ON scripts (scheduled_restart_at)
  WHERE scheduled_restart_at IS NOT NULL;
