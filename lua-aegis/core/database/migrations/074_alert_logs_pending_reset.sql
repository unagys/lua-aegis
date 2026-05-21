-- - migration 074 — defer HWID reset webhook until next-exec rebind, so the alert can include both - \\
-- - the cleared HWID and the freshly-bound one in the same payload. populated by the reset endpoints; - \\
-- - cleared by /v9/init after a successful rebind + alert fire.                                       - \\
-- -                                                                                                    - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                       - \\

alter table users add column if not exists pending_reset_old_hwid text default null;

-- - tiny partial index: only the rows with a pending fire (typically 0–N rows where N = active users - \\
-- - mid-reset). lets /v9/init quickly probe "is there a pending alert?" without a full-table scan.    - \\
create index if not exists idx_users_pending_reset_old_hwid
  on users (id) where pending_reset_old_hwid is not null;
