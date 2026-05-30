-- - 090: per-session re-key (audit C1). adds obfuscation-format tag + per-build tag to scripts.    - \\
-- - obf_format = 1 (legacy, cdn_key-decrypted blob) | 2 (server re-keyed inner core). default 1 so   - \\
-- - every existing row stays exactly as today — zero behavior change until a script is re-obfuscated  - \\
-- - with LUA_AEGIS_OBF_FORMAT2=1. obf_build = per-build random tag; the server derives the inner key  - \\
-- - IK = HMAC(BS_SECRET,'ikv1:'+uuid+':'+obf_build) from it, so IK rotates on every re-obfuscation    - \\
-- - and is never stored. NULL = legacy build (no inner key). also feeds the H3 FFA-key rotation.       - \\
-- -                                                                                                     - \\
-- - ADDITIVE + idempotent (IF NOT EXISTS). no drop, no backfill of real data, no production guard       - \\
-- - needed — but run `npm run db:backup` first per repo policy before any schema change.                 - \\

ALTER TABLE scripts ADD COLUMN IF NOT EXISTS obf_format integer NOT NULL DEFAULT 1;
ALTER TABLE scripts ADD COLUMN IF NOT EXISTS obf_build  text;
