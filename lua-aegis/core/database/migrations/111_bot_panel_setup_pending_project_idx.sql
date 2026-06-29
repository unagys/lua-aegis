-- - 111 - cover the project_uuid FK added by bot_panel_setup_pending. - \\

create index if not exists bot_panel_setup_pending_project_idx
  on public.bot_panel_setup_pending (project_uuid);
