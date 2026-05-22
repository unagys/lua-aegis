-- - migration 081 — lock the migration-080 active-keys quota RPCs to service_role only. mirrors     - \\
-- - migration 079: SECURITY DEFINER functions bypass RLS, and PostgREST exposes them to `anon` by    - \\
-- - default — so anyone with the project's public anon key could call account_release_keys(<any id>) - \\
-- - to refund slots and bypass the plan cap. revoke EXECUTE from PUBLIC/anon/authenticated; the app   - \\
-- - calls these only via the service_role key.                                                         - \\
-- -                                                                                                     - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                        - \\

revoke execute on function account_try_consume_keys(uuid, int, int) from public, anon, authenticated;
revoke execute on function account_release_keys(uuid, int)          from public, anon, authenticated;

grant  execute on function account_try_consume_keys(uuid, int, int) to service_role;
grant  execute on function account_release_keys(uuid, int)          to service_role;
