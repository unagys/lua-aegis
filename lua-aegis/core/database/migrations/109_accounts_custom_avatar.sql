-- 109_accounts_custom_avatar.sql
-- - user-uploaded custom avatar. additive + non-destructive: ONE nullable column, no data touched.     - \\
-- - kept SEPARATE from accounts.avatar (the bare Discord hash) on purpose — the Discord login flow      - \\
-- - re-syncs accounts.avatar on every sign-in (v3.auth_by_discord), so reusing that column would wipe  - \\
-- - a user's uploaded avatar each login. custom_avatar_url survives untouched.                          - \\
-- -                                                                                                      - \\
-- - VALUE SHAPE: a relative app path `/avatars/{account_id}?v={unix_ts}` (NOT an R2 url). the bytes     - \\
-- - live in the PRIVATE scripts bucket at avatars/{account_id} and are streamed by GET /avatars/[id],   - \\
-- - so the public R2 bucket stays unused and scripts stay private. the ?v= component busts browser /    - \\
-- - CDN cache on re-upload. null = no upload → resolve_avatar_url() falls back to the Discord avatar,    - \\
-- - then a deterministic default template.                                                              - \\
-- -                                                                                                      - \\
-- - run AFTER `npm run db:backup` per CLAUDE.md. safe to re-run (IF NOT EXISTS guard).                   - \\

alter table public.accounts
  add column if not exists custom_avatar_url text;
