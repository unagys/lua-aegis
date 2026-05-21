-- =========================================================
-- 036_project_banned_hwids_roblox_username.sql
-- =========================================================
-- pure data column — added so the dashboard "manage HWID blacklist" view (and the existing audit
-- log lookups) can show admins WHO got banned without forcing them to cross-reference users by
-- HWID hash. populated best-effort at ban time from the loader-supplied roblox username; null
-- when unavailable (e.g. legacy bans, FFA tampers where session_info hasn't landed yet).
--
-- nullable because: existing rows have no value, FFA tamper reports may lack the field, and we
-- never want a missing username to block the ban write itself.
-- additive, idempotent.

ALTER TABLE project_banned_hwids
  ADD COLUMN IF NOT EXISTS roblox_username TEXT NULL;
