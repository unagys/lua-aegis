-- - migration 115 — per-account monthly EXECUTION quota. additive: backs PLAN_LIMITS.executions_mo    - \\
-- - (free = 10_000, paid = unlimited) with a real counter so the v9 loader /start step can enforce the  - \\
-- - cap. counter resets when the stored UTC-month period rolls over. clones migration 078's obfuscation - \\
-- - quota pattern exactly (atomic check-and-consume under a row lock).                                   - \\
-- -                                                                                                       - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                          - \\

alter table accounts add column if not exists exec_count  int not null default 0;
alter table accounts add column if not exists exec_period text;   -- - 'YYYY-MM' (UTC); null until first consume - \\

-- - atomic check-and-consume. SELECT ... FOR UPDATE locks the account row so concurrent /start calls  - \\
-- - for the same owner serialize (no over-count past the cap). resets on a new UTC month, then either  - \\
-- - rejects (at/over cap) or increments. returns true when a slot was consumed. SECURITY DEFINER —     - \\
-- - callers are service-role. mirrors account_try_consume_obfuscation (078).                            - \\
create or replace function account_try_consume_execution(p_account_id uuid, p_cap int)
returns boolean
language plpgsql
security definer
as $$
declare
  v_period text := to_char(now() at time zone 'utc', 'YYYY-MM');
  v_count  int;
  v_stored text;
begin
  select exec_count, exec_period into v_count, v_stored
    from accounts where id = p_account_id for update;

  if not found then
    return false;
  end if;

  -- - reset the running count when the stored period is not the current UTC month - \\
  if v_stored is distinct from v_period then
    v_count := 0;
  end if;

  if v_count >= p_cap then
    update accounts set exec_count = v_count, exec_period = v_period, updated_at = now() where id = p_account_id;
    return false;
  end if;

  update accounts set exec_count = v_count + 1, exec_period = v_period, updated_at = now() where id = p_account_id;
  return true;
end;
$$;

-- - refund a slot (floored at 0) — kept for symmetry; the /start gate serves on success so it's rarely - \\
-- - needed. - \\
create or replace function account_refund_execution(p_account_id uuid)
returns void
language sql
security definer
as $$
  update accounts
     set exec_count  = greatest(exec_count - 1, 0),
         updated_at  = now()
   where id = p_account_id;
$$;

-- - SECURITY DEFINER funcs are exposed to anon by PostgREST — revoke + re-grant to service_role only  - \\
-- - (mirrors migration 079's grant lock). - \\
revoke execute on function account_try_consume_execution(uuid, int) from public, anon, authenticated;
grant  execute on function account_try_consume_execution(uuid, int) to service_role;
revoke execute on function account_refund_execution(uuid)           from public, anon, authenticated;
grant  execute on function account_refund_execution(uuid)           to service_role;
