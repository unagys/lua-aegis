-- - migration 078 — per-account monthly obfuscation quota. additive: backs PLAN_LIMITS.obfuscations_mo - \\
-- - with a real counter so script create/update can enforce the cap. counter resets when the stored     - \\
-- - UTC-month period rolls over. mirrors migration 073's atomic-increment RPC pattern.                    - \\
-- -                                                                                                        - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                            - \\

alter table accounts add column if not exists obf_count  int not null default 0;
alter table accounts add column if not exists obf_period text;   -- - 'YYYY-MM' (UTC); null until first consume - \\

-- - atomic check-and-consume. SELECT ... FOR UPDATE locks the account row so concurrent callers for - \\
-- - the same account serialize (no over-count past the cap). resets the counter on a new UTC month,   - \\
-- - then either rejects (at/over cap) or increments. returns true when a slot was consumed.            - \\
-- - SECURITY DEFINER mirrors migration 073 (callers are service-role anyway).                          - \\
create or replace function account_try_consume_obfuscation(p_account_id uuid, p_cap int)
returns boolean
language plpgsql
security definer
as $$
declare
  v_period text := to_char(now() at time zone 'utc', 'YYYY-MM');
  v_count  int;
  v_stored text;
begin
  select obf_count, obf_period into v_count, v_stored
    from accounts where id = p_account_id for update;

  if not found then
    return false;
  end if;

  -- - reset the running count when the stored period is not the current UTC month - \\
  if v_stored is distinct from v_period then
    v_count := 0;
  end if;

  if v_count >= p_cap then
    -- - still persist the period rollover so the row reflects the current month - \\
    update accounts set obf_count = v_count, obf_period = v_period, updated_at = now() where id = p_account_id;
    return false;
  end if;

  update accounts set obf_count = v_count + 1, obf_period = v_period, updated_at = now() where id = p_account_id;
  return true;
end;
$$;

-- - refund a slot consumed for an obfuscation that then failed (floored at 0). - \\
create or replace function account_refund_obfuscation(p_account_id uuid)
returns void
language sql
security definer
as $$
  update accounts
     set obf_count  = greatest(obf_count - 1, 0),
         updated_at = now()
   where id = p_account_id;
$$;
