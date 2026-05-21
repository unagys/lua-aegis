-- !!! migration 030: shrink analytics retention from 90 days to 30 days !!! \\
-- - dashboard now shows 24h/7d/30d only (90d tab dropped) — keep daily rollup for 30 days, - \\
-- - then archive into analytics_monthly (created in migration 019). totals are preserved; - \\
-- - jsonb breakdowns (by_script/by_place/...) are dropped past 30d (dashboard never reads them). - \\
-- - SAFETY: this only redefines analytics_rollup_monthly() with a tighter cutoff. - \\
-- -         the cron job still runs daily at 03:00 UTC (scheduled in migration 019). - \\
-- -         BACKUP REMINDER: run `npm run db:backup` for the analytics table before applying. - \\

create or replace function public.analytics_rollup_monthly()
returns void
language plpgsql
security definer
as $$
declare
  v_cutoff date := (now() - interval '30 days')::date;
begin

  -- - archive daily rows older than cutoff into monthly aggregates - \\
  insert into public.analytics_monthly (project_id, year_month, exec_count, ffa_count, unique_users)
  select
    project_id,
    date_trunc('month', day)::date as year_month,
    sum(exec_count),
    sum(ffa_count),
    sum(unique_users)
    from public.analytics
   where day < v_cutoff
   group by project_id, date_trunc('month', day)
  on conflict (project_id, year_month) do update set
    exec_count   = analytics_monthly.exec_count   + excluded.exec_count,
    ffa_count    = analytics_monthly.ffa_count    + excluded.ffa_count,
    unique_users = analytics_monthly.unique_users + excluded.unique_users,
    archived_at  = now();

  -- - delete the daily rows we just archived - \\
  delete from public.analytics where day < v_cutoff;

end;
$$;

grant execute on function public.analytics_rollup_monthly() to service_role;
