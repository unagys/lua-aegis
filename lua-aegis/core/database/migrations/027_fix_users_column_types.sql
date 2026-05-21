-- - 027 — corrective: ensure timestamp-bearing user columns are bigint (unix seconds), not timestamptz. -- \\
-- - migration 015 was supposed to recreate users with the unified bigint schema. on some databases the  -- \\
-- - old schema from migration 008 survived (timestamptz). symptom: user_claim_key insert fails with     -- \\
-- - "date/time field value out of range" because PostgREST sends 1.7e9 ints to a timestamptz column.    -- \\
-- - this migration is idempotent: each ALTER fires only when the current type is timestamptz.           -- \\

do $$
declare
  __col text;
  __cur text;
begin
  for __col in select unnest(array['last_seen_at', 'key_expire', 'last_reset', 'ban_until']) loop

    select data_type
      into __cur
      from information_schema.columns
     where table_schema = 'public'
       and table_name   = 'users'
       and column_name  = __col;

    if __cur = 'timestamp with time zone' then
      execute format(
        'alter table public.users alter column %I type bigint using extract(epoch from %I)::bigint',
        __col, __col
      );
      raise notice '[027] converted users.% from timestamptz → bigint', __col;
    elsif __cur is null then
      raise notice '[027] users.% does not exist (skipping)', __col;
    else
      raise notice '[027] users.% already %, no change', __col, __cur;
    end if;

  end loop;
end$$;
