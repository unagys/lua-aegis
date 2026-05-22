-- - migration 080 — per-account active-keys counter for atomic plan-cap enforcement. closes the   - \\
-- - TOCTOU race in app-layer `keys_capacity` where N concurrent generate requests could each pass  - \\
-- - the count check + insert, exceeding the plan cap by N×limit. mirrors migration 078 obfuscation - \\
-- - pattern: SELECT ... FOR UPDATE on accounts row + atomic counter increment.                      - \\
-- -                                                                                                  - \\
-- - active keys = claimed users (joined to projects.owner_id) + unclaimed unused_keys (owner_id).    - \\
-- - the counter is RPC-maintained on consume and explicitly refunded on insert failure. natural       - \\
-- - drift from key deletes is reconciled by a periodic cron job (see                                  - \\
-- - app/api/cron/reconcile_keys_count) — over-tight cap rejection on legitimate users self-heals.      - \\
-- -                                                                                                    - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                       - \\

alter table accounts add column if not exists active_keys_count int not null default 0;

-- - one-time backfill from existing rows. owner_id is direct on unused_keys; users joins via projects. - \\
update accounts a set active_keys_count = (
  coalesce((
    select count(*) from users u
      join projects p on p.id = u.project_id
      where p.owner_id = a.id
  ), 0) +
  coalesce((
    select count(*) from unused_keys uk where uk.owner_id = a.id
  ), 0)
);

-- - atomic check-and-consume. SELECT ... FOR UPDATE locks the account row so concurrent callers for - \\
-- - the same account serialize (no over-count past the cap). returns true when slots were consumed.   - \\
-- - SECURITY DEFINER mirrors migration 078 (callers are service-role anyway).                          - \\
create or replace function account_try_consume_keys(p_account_id uuid, p_count int, p_cap int)
returns boolean
language plpgsql
security definer
as $$
declare
  v_count int;
begin
  select active_keys_count into v_count
    from accounts where id = p_account_id for update;

  if not found then
    return false;
  end if;

  if v_count + p_count > p_cap then
    return false;
  end if;

  update accounts
     set active_keys_count = v_count + p_count,
         updated_at        = now()
   where id = p_account_id;

  return true;
end;
$$;

-- - refund N slots (floored at 0). called when an insert fails after consume succeeded, OR when a - \\
-- - key is deleted (so the counter eventually re-syncs with reality).                              - \\
create or replace function account_release_keys(p_account_id uuid, p_count int)
returns void
language sql
security definer
as $$
  update accounts
     set active_keys_count = greatest(active_keys_count - p_count, 0),
         updated_at        = now()
   where id = p_account_id;
$$;
