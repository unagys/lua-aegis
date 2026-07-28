-- =========================================================
-- 119_key_freezing_and_expire_cleanup.sql
-- =========================================================
-- - Key freezing (claimed keys only) + per-project "delete keys after they expire".               - \\
-- -                                                                                                  - \\
-- - FREEZE = pause a key's remaining time + block its execution. we snapshot the remaining seconds  - \\
-- -   at freeze time (frozen_remaining_s) and leave key_expire untouched; the server blocks the key  - \\
-- -   via status='frozen' (key_resolver), so the frozen absolute key_expire is never consulted for   - \\
-- -   an auth verdict while frozen. UNFREEZE re-anchors key_expire = now + frozen_remaining_s so the  - \\
-- -   countdown resumes exactly where it stopped (mirrors user_extend_expire's now+delta pattern).    - \\
-- -                                                                                                    - \\
-- - additive only (new nullable columns + partial index + RPCs + one cron job). no DROP/DELETE of     - \\
-- - existing data. run AFTER `npm run db:backup` per CLAUDE.md.                                        - \\
-- - STATUS: APPLIED to project qyqymudmsayyjsgnrjhy (ATOMICALS) on 2026-07-21 — verified cols+idx+4    - \\
-- - RPCs+cron 'expired-keys-purge' active, grants service_role-only.                                    - \\

-- !!! 1. columns on users !!! --
alter table public.users add column if not exists frozen_at          bigint;   -- unix seconds when frozen; null = not frozen
alter table public.users add column if not exists frozen_remaining_s bigint;   -- remaining seconds snapshot at freeze; null = permanent key / not frozen

-- - partial index: the dashboard "Frozen" filter lists only frozen rows per project. - \\
create index if not exists idx_users_frozen on public.users (project_id) where frozen_at is not null;


-- !!! 2. freeze / unfreeze batch RPCs (service_role only) !!! --
-- - set-based, scoped by (id-array + project_id) so a cross-tenant id in p_ids simply never matches   - \\
-- - (defense-in-depth on top of the controller's ownership gate). mirror the grant lockdown of         - \\
-- - migration 099 so PostgREST anon/authenticated can't freeze arbitrary keys.                          - \\

create or replace function public.users_freeze_batch(p_ids uuid[], p_project_id uuid)
returns int
language plpgsql
security definer
as $$
declare
  v_now   bigint := floor(extract(epoch from now()))::bigint;
  v_count int;
begin
  update public.users
     set frozen_at          = v_now,
         frozen_remaining_s  = case when key_expire is null then null
                                    else greatest(0, key_expire - v_now) end
   where id = any(p_ids)
     and project_id = p_project_id
     and frozen_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.users_unfreeze_batch(p_ids uuid[], p_project_id uuid)
returns int
language plpgsql
security definer
as $$
declare
  v_now   bigint := floor(extract(epoch from now()))::bigint;
  v_count int;
begin
  update public.users
     set key_expire         = case when frozen_remaining_s is null then key_expire
                                   else v_now + frozen_remaining_s end,
         frozen_at          = null,
         frozen_remaining_s = null
   where id = any(p_ids)
     and project_id = p_project_id
     and frozen_at is not null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.users_freeze_batch(uuid[], uuid)   from public;
revoke execute on function public.users_freeze_batch(uuid[], uuid)   from anon;
revoke execute on function public.users_freeze_batch(uuid[], uuid)   from authenticated;
grant  execute on function public.users_freeze_batch(uuid[], uuid)   to service_role;

revoke execute on function public.users_unfreeze_batch(uuid[], uuid) from public;
revoke execute on function public.users_unfreeze_batch(uuid[], uuid) from anon;
revoke execute on function public.users_unfreeze_batch(uuid[], uuid) from authenticated;
grant  execute on function public.users_unfreeze_batch(uuid[], uuid) to service_role;

-- - project-wide variants: freeze / unfreeze EVERY claimed key in a project (backs the Manage Users - \\
-- - modal's "Freeze All" tab, same semantics as compensate's project-wide extend).                   - \\

create or replace function public.users_freeze_all_by_project(p_project_id uuid)
returns int
language plpgsql
security definer
as $$
declare
  v_now   bigint := floor(extract(epoch from now()))::bigint;
  v_count int;
begin
  update public.users
     set frozen_at          = v_now,
         frozen_remaining_s  = case when key_expire is null then null
                                    else greatest(0, key_expire - v_now) end
   where project_id = p_project_id
     and frozen_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.users_unfreeze_all_by_project(p_project_id uuid)
returns int
language plpgsql
security definer
as $$
declare
  v_now   bigint := floor(extract(epoch from now()))::bigint;
  v_count int;
begin
  update public.users
     set key_expire         = case when frozen_remaining_s is null then key_expire
                                   else v_now + frozen_remaining_s end,
         frozen_at          = null,
         frozen_remaining_s = null
   where project_id = p_project_id
     and frozen_at is not null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.users_freeze_all_by_project(uuid)   from public;
revoke execute on function public.users_freeze_all_by_project(uuid)   from anon;
revoke execute on function public.users_freeze_all_by_project(uuid)   from authenticated;
grant  execute on function public.users_freeze_all_by_project(uuid)   to service_role;

revoke execute on function public.users_unfreeze_all_by_project(uuid) from public;
revoke execute on function public.users_unfreeze_all_by_project(uuid) from anon;
revoke execute on function public.users_unfreeze_all_by_project(uuid) from authenticated;
grant  execute on function public.users_unfreeze_all_by_project(uuid) to service_role;


-- !!! 3. per-project "delete keys after they expire" purge !!! --
-- - deletes expired CLAIMED keys for projects that opted in via settings.delete_expired_keys=true.  - \\
-- - guards:                                                                                          - \\
-- -   frozen_at IS NULL  → NEVER delete a frozen key (its key_expire may be in the past but paused)   - \\
-- -   reward_id IS NULL  → reward keys keep their own 7-day dispute-window purge (migration 064)       - \\
-- - hourly tick; LIMIT 50000 per sweep so the DELETE never long-locks the table.                       - \\

select cron.unschedule(jobid) from cron.job where jobname = 'expired-keys-purge';
select cron.schedule(
  'expired-keys-purge',
  '15 * * * *',
  $$delete from public.users u
     using public.projects p
    where u.project_id = p.id
      and coalesce((p.settings->>'delete_expired_keys')::boolean, false) is true
      and u.frozen_at is null
      and u.reward_id is null
      and u.key_expire is not null
      and u.key_expire < floor(extract(epoch from now()))::bigint
      and u.id in (
        select u2.id from public.users u2
        join public.projects p2 on p2.id = u2.project_id
        where coalesce((p2.settings->>'delete_expired_keys')::boolean, false) is true
          and u2.frozen_at is null
          and u2.reward_id is null
          and u2.key_expire is not null
          and u2.key_expire < floor(extract(epoch from now()))::bigint
        limit 50000
      )$$
);
