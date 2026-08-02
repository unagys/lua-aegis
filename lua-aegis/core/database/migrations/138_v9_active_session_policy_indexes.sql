-- - Concurrent indexes for bounded active-session policy snapshots. Run outside a transaction. - \\

create index concurrently if not exists idx_sessions_v9_policy_user
  on public.sessions (project_id, user_id, created_at desc, session_id)
  where protocol_version = 'v9' and started = true;

create index concurrently if not exists idx_sessions_v9_policy_script
  on public.sessions (project_id, script_id, created_at desc, session_id)
  where protocol_version = 'v9' and started = true;

create index concurrently if not exists idx_sessions_v9_policy_claimed
  on public.sessions (project_id, created_at desc, session_id)
  where protocol_version = 'v9' and started = true and auth_kind = 'claimed';
