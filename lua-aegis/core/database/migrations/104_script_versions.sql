-- - 104 — script_versions: append-only snapshot of each obfuscated script artifact, backing the     - \\
-- - dashboard "Version History" page (list + restore/redo).                                          - \\
-- - SECURITY: a row stores ONLY the Luraph-obfuscated blob (copied to a per-version R2 key) plus the - \\
-- - metadata tuple the v9 serve path needs to reproduce that version — the raw source is NEVER here. - \\
-- - a new snapshot is taken whenever a script's .lua is (re)uploaded; restore copies a version's     - \\
-- - blob back over the live key (no re-obfuscation). per-plan ring buffer: rows beyond the plan's    - \\
-- - max_script_versions cap are pruned oldest-first by the app.                                       - \\
-- - additive only.                                                                                    - \\

create table if not exists public.script_versions (
  id             uuid         primary key default gen_random_uuid(),
  script_id      uuid         not null references public.scripts(id)   on delete cascade,
  project_id     uuid         not null references public.projects(id)  on delete cascade,
  owner_id       uuid         not null references public.accounts(id)  on delete cascade,
  version_seq    integer      not null,
  obf_path       text         not null,
  obf_size       integer      null,
  obf_format     integer      not null default 1,
  obf_build      text         null,
  obf_weave      boolean      not null default false,
  weave_id       text         null,
  weave_local_uw boolean      not null default false,
  note           text         null,
  created_at     timestamptz  not null default now()
);

-- - list hot path: newest-first version list for a given script (also serves max(version_seq)) - \\
create index if not exists script_versions_script_seq_idx
  on public.script_versions (script_id, version_seq desc);
