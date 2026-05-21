-- - 022 — script_outbound_messages: queue of toast messages waiting to be delivered to running script sessions - \\
-- - producer: lua-aegis-user-bot via /api/v3/projects/.../sessions/.../message endpoint.                       - \\
-- - consumer: heartbeat handler — drains undelivered rows for the session_id and includes them in response.    - \\
-- - rows expire after 5 minutes by default so dead sessions never accumulate undeliverable mail.              - \\
-- - additive only.                                                                                            - \\

create table if not exists public.script_outbound_messages (
  id            uuid         primary key default gen_random_uuid(),
  session_id    text         not null,
  project_id    uuid         null     references public.projects(id) on delete cascade,
  user_id       uuid         null     references public.users(id)    on delete cascade,
  payload       text         not null,
  created_at    timestamptz  not null default now(),
  delivered_at  timestamptz  null,
  expires_at    timestamptz  not null default (now() + interval '5 minutes')
);

-- - heartbeat hot path: undelivered rows for a given session_id, ordered by creation - \\
create index if not exists script_outbound_messages_session_undelivered_idx
  on public.script_outbound_messages (session_id, created_at)
  where delivered_at is null;

-- - cleanup index: expire_old() purges rows where expires_at < now() - \\
create index if not exists script_outbound_messages_expires_at_idx
  on public.script_outbound_messages (expires_at);
