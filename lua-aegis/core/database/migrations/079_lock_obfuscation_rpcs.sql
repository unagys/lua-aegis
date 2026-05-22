-- - migration 079 — lock the migration-078 obfuscation-quota RPCs to service_role only. they are     - \\
-- - SECURITY DEFINER (bypass RLS), and PostgREST exposes SECURITY DEFINER functions to the public      - \\
-- - `anon` role by default — so anyone with the project's public anon key could call                  - \\
-- - account_refund_obfuscation(<any account>) to zero the counter and bypass the monthly cap. revoke   - \\
-- - EXECUTE from PUBLIC/anon/authenticated; the app calls these only via the service_role key.          - \\
-- -                                                                                                      - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                          - \\

revoke execute on function account_try_consume_obfuscation(uuid, int) from public, anon, authenticated;
revoke execute on function account_refund_obfuscation(uuid)           from public, anon, authenticated;

grant  execute on function account_try_consume_obfuscation(uuid, int) to service_role;
grant  execute on function account_refund_obfuscation(uuid)           to service_role;
