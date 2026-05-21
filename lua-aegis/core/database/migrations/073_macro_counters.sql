-- - migration 073 — back the LGS_ScriptExecutions + LGS_TotalSessions loader macros with real     - \\
-- - per-script and per-user counters. additive only.                                                - \\
-- -                                                                                                  - \\
-- - increment sites:                                                                                  - \\
-- -   scripts.total_executions → controller/v9/v9.auth_start.controller.ts (per exec, fire-and-forget) - \\
-- -   users.total_sessions     → controller/v9/v9.auth_init.controller.ts + v8 mirror (per session     - \\
-- -                              create, whitelist branch only — FFA has no user_id)                    - \\
-- -                                                                                                      - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                          - \\

alter table scripts add column if not exists total_executions bigint not null default 0;
alter table users   add column if not exists total_sessions   bigint not null default 0;

-- - secondary index on scripts.total_executions — supports future "top scripts" sorting in the        - \\
-- - dashboard without doing a full scan. cheap; ~32 bytes/row.                                          - \\
create index if not exists idx_scripts_total_executions on scripts (total_executions);

-- - atomic-increment RPCs. mirror the user_increment_total_executions pattern already used by         - \\
-- - core/database/dal/users.ts so the DAL helpers stay one-liners. SECURITY DEFINER so RLS doesn't     - \\
-- - block the increment when called from a service-role context that happens to be wrapped in an RLS   - \\
-- - layer (defensive — current callers are all service-role anyway).                                    - \\

create or replace function script_increment_total_executions(p_script_id uuid)
returns void
language sql
security definer
as $$
  update scripts
     set total_executions = total_executions + 1,
         updated_at       = now()
   where id = p_script_id;
$$;

create or replace function user_increment_total_sessions(p_user_id uuid)
returns void
language sql
security definer
as $$
  update users
     set total_sessions = total_sessions + 1,
         updated_at     = now()
   where id = p_user_id;
$$;
