# Private PostgreSQL runtime

Lua Aegis keeps PostgreSQL and PostgREST on loopback. PostgREST listens on `3010`; the loopback-only Nginx gateway on `3009` strips the Supabase client's `/rest/v1` prefix. Neither port, nor PostgreSQL `5432`, may be exposed publicly.

The production service uses PostgreSQL 17, page checksums, SCRAM authentication, `pg_cron`, a login-only `authenticator` role, and a `service_role` JWT. Raw `pg` callers use a separate loopback-only `app_database` login. Application processes never receive the PostgreSQL superuser credential.

Before the final migration snapshot, stop every web, bot, handoff, cron, and external process that can write to the source database. Verify no writer remains, run `npm run db:backup` against the source, and confirm the snapshot directory contains a complete `manifest.json`. Keeping writers stopped is what makes the relation-by-relation logical snapshot globally consistent. Bootstrap and restore scripts refuse non-loopback targets, query-string host overrides, non-empty databases, and `NODE_ENV=production`; production restoration is a deliberate operator action with `NODE_ENV=migration` against the isolated `lua_aegis` database.

PostgREST is pinned to `v14.16`. The Linux static archive SHA-256 is `36b8ae140f188cfcd6003494805bf35a41e895f88c12be9183d60f91782145c6`.

`backup.timer` creates a private, checksummed custom-format dump under `/var/lib/lua-aegis-postgres-backups` every six hours and verifies its archive catalog before publishing it. It encrypts a second copy with root-only AES-256-OCB key material, verifies decryption, and uploads that copy to the private R2 prefix `database-backups/v1/`. Local dumps are retained for 35 days. `integrity.timer` runs `pg_amcheck` weekly so damaged heap or index pages are reported separately from backup failures.

The dump keeps object ownership and ACL entries. A disaster restore must create the database roles first with `configure_postgrest.mjs` plus the bootstrap SQL, then restore the archive as the PostgreSQL administrator.

`cutover_env.mjs` accepts explicit `.env` paths under the approved production roots and requires `LUA_AEGIS_CUTOVER_WRITERS_STOPPED=1` as an operator acknowledgement. It saves the original files under `/etc/lua-aegis/cutover-backups/`, then atomically installs the local PostgREST URL, service JWT, and raw PostgreSQL URL for both current and legacy migration variables. Start the writers only after the restore, row counts, constraints, and local health checks pass. Rollback means restoring the exact saved files, stopping the local writers, and restarting the same processes against Supabase. Keep the Supabase project and final source snapshot untouched for at least 35 days.

`configure_postgrest.mjs` creates credentials only when the entire credential set is absent. A normal rerun preserves an existing private set; a partial set fails closed so role passwords and application files cannot drift apart.
