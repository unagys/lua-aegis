-- - 096: "must wear server tag" reward gate. additive, mirrors 095's require_discord_server. - --
-- - the tag's server reuses discord_server_id (you can only wear a tag of a server you're in), - --
-- - so no extra column is needed. verification reads the visitor's primary_guild server-side.  - --
alter table public.rewards
  add column if not exists require_server_tag boolean not null default false;
