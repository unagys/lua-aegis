-- =========================================================
-- 094_scripts_updated_at_exec_counter.sql
-- =========================================================
-- - bug: scripts.updated_at (dashboard "last edited / uploaded" time) got bumped on EVERY script  -- \\
-- - execution. two causes stacked: (1) script_increment_total_executions explicitly set            -- \\
-- - updated_at = now(), and (2) the scripts_updated_at BEFORE-UPDATE trigger runs set_updated_at()  -- \\
-- - on ANY row update. effect: busy scripts (Fish It, Car Driving, ...) always looked "just         -- \\
-- - re-uploaded" because the per-exec counter touches the row constantly.                            -- \\
-- - fix: updated_at must change ONLY on a real edit / re-upload / re-obfuscate, never on a run.       -- \\
-- - both changes are required — the trigger WHEN gate alone wouldn't help while the RPC still set     -- \\
-- - updated_at explicitly, and dropping the RPC's set alone wouldn't help while the trigger fired      -- \\
-- - unconditionally. additive + idempotent.                                                            -- \\

-- step 1: the per-exec counter no longer touches updated_at — just bumps the counter.
create or replace function public.script_increment_total_executions(p_script_id uuid)
returns void
language sql
security definer
as $$
  update scripts
     set total_executions = total_executions + 1
   where id = p_script_id;
$$;

-- step 2: the updated_at trigger now SKIPS counter-only updates — it fires only when total_executions
-- is unchanged (i.e. a genuine edit: version / artifact / status / name / flags), so updated_at
-- tracks edits, not executions. a real edit never changes total_executions, so it still bumps.
drop trigger if exists scripts_updated_at on public.scripts;
create trigger scripts_updated_at
  before update on public.scripts
  for each row
  when (new.total_executions is not distinct from old.total_executions)
  execute function set_updated_at();
