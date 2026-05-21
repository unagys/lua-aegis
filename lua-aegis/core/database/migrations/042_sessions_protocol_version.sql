-- =========================================================
-- 042_sessions_protocol_version.sql
-- =========================================================
-- additive migration: tag every session with the protocol version that created it (v8 / v9).
-- this column is the primary defense against cross-protocol session activation:
--
-- attack closed: a v9 /init creates a session row (started=false, metadata.key=user_key). prior
-- to this migration, /v8/auth/start could look up that row by raw UUID, decrypt the AK1 layer
-- with the leaked key, and validate only the legacy XOR-nibble proof + sd/va/vb verifiers — NO
-- envelope HMAC. that meant anyone holding a leaked user_key could downgrade v9 → v8 and skip
-- every protection v9 was designed to add. now /v8/auth/start refuses rows tagged 'v9' (and
-- vice versa for /v9/auth/start), and /v8/heartbeat refuses any v9-tagged row outright.
--
-- backfill rule: existing rows ('protocol_version' is null) keep working with v8. they're
-- legacy rows that pre-date v9, so v9 endpoints don't need to accept them. for new sessions,
-- /v8/auth_init writes 'v8' and /v9/auth_init writes 'v9' explicitly.
--
-- safety: ADD COLUMN IF NOT EXISTS is idempotent. text default null is a no-op for existing rows.

alter table public.sessions
  add column if not exists protocol_version text;

create index if not exists idx_sessions_protocol_version
  on public.sessions (protocol_version)
  where protocol_version is not null;
