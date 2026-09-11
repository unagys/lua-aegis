-- - Purge terminal receipts in bounded batches after their one-hour retention window. - \\

select cron.unschedule(jobid)
  from cron.job
 where jobname = 'purge-session-terminal-receipts';

select cron.schedule(
  'purge-session-terminal-receipts',
  '* * * * *',
  $$
    delete from public.session_terminal_receipts
    where terminal_id in (
      select terminal_id
        from public.session_terminal_receipts
       where expires_at < clock_timestamp()
       order by expires_at asc, terminal_id asc
       limit 5000
    );
  $$
);
