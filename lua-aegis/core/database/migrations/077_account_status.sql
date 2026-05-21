-- - migration 077 — account ban status. additive: adds a suspension flag to accounts so the       - \\
-- - management bot can ban / unban a customer. a banned account is rejected by api_key_gate (its    - \\
-- - api_key stops working) and at dashboard login. unban clears it. no data is dropped.             - \\
-- -                                                                                                  - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                     - \\

alter table accounts add column if not exists status     text   not null default 'active';
alter table accounts add column if not exists banned_at  bigint;
alter table accounts add column if not exists ban_reason text;

-- - guard rail: only 'active' | 'banned'. NOT VALID skips the add-time scan; VALIDATE then checks   - \\
-- - existing rows (all defaulted to 'active', so it passes instantly). wrapped so re-runs are safe.  - \\
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_status_chk') then
    alter table accounts add constraint accounts_status_chk check (status in ('active','banned')) not valid;
    alter table accounts validate constraint accounts_status_chk;
  end if;
end $$;
