-- !!! migration 018: per-script lifetime exec counter (FFA-aware) !!! \\
-- - fixes the regression where SUM(users.total_executions) misses FFA execs (no user row) - \\
-- - this counter is incremented on EVERY successful exec, regardless of mode - \\
-- - O(1) read for the Total Executions dashboard stat - \\

alter table public.scripts
  add column if not exists total_executions bigint not null default 0;

-- !!! atomic increment RPC — used by activity_log_event on every exec !!! \\

create or replace function public.script_increment_total_executions(p_script_id uuid)
returns void
language plpgsql
security definer
as $$
begin
  update public.scripts
     set total_executions = total_executions + 1
   where id = p_script_id;
end;
$$;

grant execute on function public.script_increment_total_executions(uuid) to anon, authenticated, service_role;

-- !!! one-time backfill from existing data so the counter starts non-zero where applicable !!! \\
-- - safe to re-run: idempotent if total_executions still equals the sum below - \\

update public.scripts s
   set total_executions = (
     select coalesce(sum(u.total_executions), 0)
       from public.users u
      where u.script_id = s.id
   )
 where total_executions = 0;
