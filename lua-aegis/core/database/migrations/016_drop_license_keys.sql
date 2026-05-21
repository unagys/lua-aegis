-- !!! migration 016: drop legacy license_keys table !!! \\
-- - all key data is now split between unused_keys (unclaimed) and users (claimed) - \\
-- - no application code references license_keys after migration 015 - \\
-- - CASCADE removes any dangling FK rows in activity / sessions / users.key_id - \\
-- - run npm run db:backup before applying - \\

drop table if exists public.license_keys cascade;

-- - drop any leftover RPCs tied to the old table - \\
drop function if exists public.user_increment_exec(uuid);
drop function if exists public.increment_key_executions(uuid);
