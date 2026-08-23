-- bounded nonce consumption for Redis fallback parity.
-- additive and idempotent: the old insert-only callers keep working with uses=1.

alter table public.auth_nonces
  add column if not exists uses integer not null default 1;

do $$
begin
  if not exists (
    select 1
      from pg_catalog.pg_constraint
     where conname = 'auth_nonces_uses_check'
       and conrelid = 'public.auth_nonces'::regclass
  ) then
    alter table public.auth_nonces
      add constraint auth_nonces_uses_check
      check (uses between 1 and 32) not valid;
  end if;
end;
$$;

alter table public.auth_nonces
  validate constraint auth_nonces_uses_check;

create or replace function public.auth_nonce_consume(
  p_nonce       text,
  p_scope       text,
  p_ttl_seconds integer,
  p_max_uses    integer
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_inserted   integer;
  v_scope      text;
  v_uses       integer;
  v_expires_at timestamptz;
  v_now        timestamptz := clock_timestamp();
begin
  if p_nonce is null
     or length(p_nonce) < 16
     or length(p_nonce) > 128
     or p_nonce !~ '^[0-9a-fA-F]+$'
     or p_scope is null
     or p_scope not in (
       'init', 'start', 'heartbeat', 'preload', 'proxy', 'rt', 'resume',
       'terminal_ack', 'pf_sync', 'pf_get', 'pf_ws'
     )
     or p_ttl_seconds is null
     or p_ttl_seconds < 1
     or p_ttl_seconds > 86400
     or p_max_uses is null
     or p_max_uses < 1
     or p_max_uses > 32 then
    return 'replay';
  end if;

  loop
    insert into public.auth_nonces (
      nonce,
      scope,
      consumed_at,
      expires_at,
      uses
    ) values (
      p_nonce,
      p_scope,
      v_now,
      v_now + make_interval(secs => p_ttl_seconds),
      1
    )
    on conflict (nonce) do nothing;

    get diagnostics v_inserted = row_count;
    if v_inserted = 1 then
      return 'accepted';
    end if;

    select n.scope, n.uses, n.expires_at
      into v_scope, v_uses, v_expires_at
      from public.auth_nonces n
     where n.nonce = p_nonce
       for update;

    -- a purge may win between the conflict and the lock. retry the insert in that case.
    if not found then
      continue;
    end if;

    if v_expires_at <= v_now then
      update public.auth_nonces n
         set scope       = p_scope,
             consumed_at = v_now,
             expires_at  = v_now + make_interval(secs => p_ttl_seconds),
             uses        = 1
       where n.nonce = p_nonce;
      return 'accepted';
    end if;

    -- the existing primary key is nonce-only, so PostgreSQL intentionally stays globally stricter
    -- than the Redis scope namespace until a separate non-destructive key migration is approved.
    if v_scope <> p_scope or v_uses >= p_max_uses then
      return 'replay';
    end if;

    update public.auth_nonces n
       set uses = n.uses + 1
     where n.nonce = p_nonce;
    return 'accepted';
  end loop;
end;
$$;

revoke execute on function public.auth_nonce_consume(text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.auth_nonce_consume(text, text, integer, integer)
  to service_role;
