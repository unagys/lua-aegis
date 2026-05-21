-- - 020 — track last manual rotation of accounts.api_key for 12-hour cooldown enforcement - \\
-- - additive only: bigint default 0 ('never rotated' so first rotation is allowed) - \\

alter table public.accounts
  add column if not exists api_key_rotated_at bigint not null default 0;

-- - index optional: queries usually go via id, not rotated_at - \\
