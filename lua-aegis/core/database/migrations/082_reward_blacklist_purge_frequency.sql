-- !!! 082: reward_blacklist purge cron frequency 1x/day → every 6 hours !!! \\
-- - previous cron at 00:55 UTC daily left expired blacklist rows lingering up to 24h. read-side    - \\
-- - filter `expires_at > now()` already prevents functional bugs, but the table bloats with stale  - \\
-- - rows for owners with active velocity-floor traffic. 6h cadence caps lag at 6h, keeps table     - \\
-- - read-path lean (less rows to filter), and stays well under any reasonable cron load budget.    - \\
-- - reverting: re-run migration 060's `'55 0 * * *'` schedule literal.                              - \\

select cron.unschedule(jobid) from cron.job where jobname = 'reward-blacklist-purge';
select cron.schedule(
  'reward-blacklist-purge',
  '0 */6 * * *',
  $$delete from public.reward_blacklist where expires_at is not null and expires_at < now()$$
);
