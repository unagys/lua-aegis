-- - sessions purge cron — batched delete every minute, max 5000 rows per run - \\
-- - requires pg_cron extension enabled in Supabase (Dashboard → Database → Extensions → pg_cron) - \\
-- - batching prevents long-running transactions on high-volume tables (100k+ sessions/day) - \\
-- - safe: only deletes rows where expires_at < now(); active sessions are never touched - \\

select cron.schedule(
  'purge-expired-sessions',
  '* * * * *',
  $$
    delete from public.sessions
    where session_id in (
      select session_id from public.sessions
      where  expires_at < extract(epoch from now())::bigint
      order  by expires_at asc
      limit  5000
    );
  $$
);
