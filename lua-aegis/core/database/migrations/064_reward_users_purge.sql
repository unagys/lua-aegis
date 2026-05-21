-- =========================================================
-- 064_reward_users_purge.sql
-- =========================================================
-- - schedule a pg_cron job that purges expired reward-issued user rows. without this, every       - \\
-- - successful reward visitor creates a permanent row in `users` table (reward_id IS NOT NULL).    - \\
-- - At scale that's unbounded growth: 100K visitors/day × 80% conversion × 365d = ~29M rows/year.  - \\
-- -                                                                                                  - \\
-- - Retention semantic matches Luarmor's "session inactive 7-10 days → delete" pattern. 7 days     - \\
-- - post-expiry is a deliberate dispute window — visitor yang complain "saya gak dapet key" within - \\
-- - a week still has their row available for forensics.                                              - \\
-- -                                                                                                   - \\
-- - filter is strict to reward keys only — whitelist keys (reward_id IS NULL) NEVER tersentuh,        - \\
-- - dispatched by another future cron if/when needed.                                                  - \\
-- -                                                                                                     - \\
-- - LIMIT 50000 untuk safety throttling — single sweep gak akan lock the table > 1s even di scale.     - \\
-- - cron tick is daily (01:05 UTC, 20 min after reward-clicks-purge); buffer waktu antar purge biar    - \\
-- - PG IOPS gak collision.                                                                              - \\
-- -                                                                                                      - \\
-- - Storage projection di 100K visitors/day, 80% conversion:                                              - \\
-- -   without this cron : unbounded (~37 GB/year @ 1.27 KB/row, or ~8.7 GB/year @ 300 B slim rows)         - \\
-- -   with this cron    : 640K rows × ~300 B = ~190 MB steady-state                                         - \\

select cron.unschedule(jobid) from cron.job where jobname = 'reward-users-purge';
select cron.schedule(
  'reward-users-purge',
  '5 1 * * *',
  $$delete from public.users
    where reward_id is not null
      and key_expire is not null
      and key_expire < extract(epoch from now() - interval '7 days')::bigint
      and id in (
        select id from public.users
        where reward_id is not null
          and key_expire is not null
          and key_expire < extract(epoch from now() - interval '7 days')::bigint
        limit 50000
      )$$
);
