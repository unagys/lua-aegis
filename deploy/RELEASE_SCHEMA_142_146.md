# Release schema 142-146

Production source must not be promoted while migrations 142-146 are missing or drifted. `deploy/deploy.sh` runs the read-only schema gate before any build or process restart.

## Backup prerequisites

`npm run db:backup` requires `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `RELEASE_SCHEMA_EXPECTED_PROJECT_REF`. The project ref is a non-secret identifier such as the hostname prefix in `https://<project-ref>.supabase.co`; the backup command rejects a REST origin that does not match it. Keep the service-role key in the protected runtime environment and never put its value in GitHub workflow text or operator logs.

## Promotion

1. Push the reviewed `codex/a7mc-external-auth-backend` branch and require `a7mc-backend-ci` to pass. Do not merge or deploy the legacy application yet.
2. As the repository owner, dispatch `protected-a7mc-schema-promotion` from that exact branch with phase `release-schema-143-146`. The job must enter the reviewer-protected `production` environment and must have only the protected secret names `SUPABASE_DB_URL` and `RELEASE_SCHEMA_EXPECTED_PROJECT_REF` available.
3. Preserve both snapshot paths printed by the workflow. The baseline must include `auth_nonces`, `audit_logs`, `invite_reward_configs`, `invite_wallets`, `invite_wallet_ledger`, and `invite_payouts`. Only the pre-144 baseline may omit `session_terminal_receipts`.
4. Record the runner's ledger, function-body, column, constraint, ACL, RLS, index, and cron verification output.
5. Run an isolated restore drill from the baseline snapshot and record row counts plus relation hashes. Do not use production as the restore target.
6. Dispatch phase `a7mc-schema-147` only after the 143-146 ledger, catalog, post-backup, and restore evidence are green. Re-run normal deployment only after both phases and the isolated ext rollout are accepted.

The apply runner refuses stale backups, unapproved execution, source checksum drift, partial schema state, concurrent migration ownership, ledger drift, catalog drift, and missing service-role or forbidden public grants.

## Rollback

The migration action is transactional. A failure before commit rolls back migrations 143-146 and their ledger entries together. Migration 142 is already live and is verified before the transaction begins. If the application fails after commit, roll back the application release while leaving the additive schema in place; the previous application does not depend on removing the new column, table, functions, or cron job.

Do not run a destructive down migration. If data restoration is required, stop promotion, keep the production database unchanged, restore the pre-migration snapshot into an isolated database, verify its manifest and row counts, and obtain explicit approval for a separate production recovery plan.
