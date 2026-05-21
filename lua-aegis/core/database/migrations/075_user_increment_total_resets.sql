-- - migration 075 — atomic-increment RPC for users.total_resets. fires from user_set_fingerprint - \\
-- - whenever fingerprint flips to null (a reset). before this, total_resets stayed at 0 because    - \\
-- - the reset path only stamped last_reset + flipped status without bumping the counter.            - \\
-- -                                                                                                  - \\
-- - mirrors user_increment_total_executions / user_increment_total_sessions /                        - \\
-- - script_increment_total_executions: SECURITY DEFINER so the increment runs under the function     - \\
-- - owner's rights when called from a service-role context wrapped in RLS.                            - \\

create or replace function user_increment_total_resets(p_user_id uuid)
returns void
language sql
security definer
as $$
  update users
     set total_resets = total_resets + 1,
         updated_at   = now()
   where id = p_user_id;
$$;
