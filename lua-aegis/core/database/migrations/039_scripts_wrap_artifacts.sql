-- =========================================================
-- 039_scripts_wrap_artifacts.sql
-- =========================================================
-- additive migration: wrap-once architecture artifacts.
--
-- before this change, every /api/v9/pl request re-wrapped the raw script source on the fly
-- (random ids + cdn_key checksums + cdn_marker + wrap_ts + minify) and AK1-encrypted it. the
-- wrap is now performed exactly ONCE at upload time and the result is persisted in R2; the
-- delivery path simply fetches the pre-wrapped blob and AK1-encrypts.
--
-- columns added (all nullable so legacy code keeps working until backfill + delivery cutover):
--   - wrapped_file_path     : R2 key for the wrap_script_static output (text)
--   - wrapped_file_size     : byte count (bigint to match file_size_bytes type)
--   - wrapped_checksum      : sha256 hex of the wrapped lua source (text)
--   - obfuscated_file_path  : R2 key for the luraph-obfuscated wrapped output (text, future)
--   - obfuscated_file_size  : byte count (bigint, future)
--   - injection_id          : random lua identifier baked into the static wrapper (text)
--
-- backfill plan (run AFTER this migration, BEFORE delivery cutover):
--   `npx tsx scripts/backfill_wrap_scripts.ts` — wraps every script with file_path set.
--
-- safety: ADD COLUMN IF NOT EXISTS is idempotent and non-destructive. no DROP / no DELETE.

alter table public.scripts add column if not exists wrapped_file_path    text;
alter table public.scripts add column if not exists wrapped_file_size    bigint;
alter table public.scripts add column if not exists wrapped_checksum     text;
alter table public.scripts add column if not exists obfuscated_file_path text;
alter table public.scripts add column if not exists obfuscated_file_size bigint;
alter table public.scripts add column if not exists injection_id         text;
