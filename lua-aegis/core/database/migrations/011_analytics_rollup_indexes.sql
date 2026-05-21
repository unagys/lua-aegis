-- - migration 011: composite indexes for analytics queries + analytics rollup by_platform column - \\
-- - fixes slow COUNT(*) and range scans on activity at scale - \\

-- !!! composite index: script_id + created_at — covers (kind, script_id, created_at) queries !!! \\
create index if not exists idx_activity_script_created
  on public.activity (script_id, created_at desc);

-- !!! composite index: project_id + created_at — covers project-scoped range queries !!! \\
create index if not exists idx_activity_project_created
  on public.activity (project_id, created_at desc);

-- !!! analytics table: add by_platform column if missing (guards against re-run) !!! \\
alter table public.analytics
  add column if not exists by_platform jsonb not null default '{}'::jsonb;
