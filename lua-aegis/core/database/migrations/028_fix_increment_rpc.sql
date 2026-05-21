-- - 028 — rewrite user_increment_total_executions: remove last_seen_at assignment. -- \\
-- - the v1 of this function (migration 015) did:                                   -- \\
-- -   last_seen_at = extract(epoch from now())::bigint                              -- \\
-- - which fails silently when last_seen_at is still timestamptz (migration 027 not  -- \\
-- - applied). since user_increment_exec swallows errors, this caused total_exec to  -- \\
-- - never increment. the updated_at trigger already keeps the row timestamp fresh,   -- \\
-- - so removing last_seen_at here is safe.                                           -- \\

create or replace function public.user_increment_total_executions(p_user_id uuid)
returns void
language plpgsql
security definer
as $$
begin
  update public.users
     set total_executions = total_executions + 1
   where id = p_user_id;
end;
$$;

grant execute on function public.user_increment_total_executions(uuid) to anon, authenticated, service_role;
