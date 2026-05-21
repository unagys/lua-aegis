-- =========================================================
-- 043_rls_bot_tables.sql
-- =========================================================
-- additive migration: enable RLS + deny_all on three bot-related tables that were created
-- without policies. Supabase advisors flag these; latent because all access today is via
-- service_role (which bypasses RLS), but any future use of the anon/publishable key would
-- expose encrypted bot keys, queued bot messages, and guild panel layouts wholesale.
--
-- pattern matches the existing deny_all policy on users/sessions/unused_keys/etc — service_role
-- always bypasses RLS, anon/authenticated get nothing. add owner-scoped read policies later if
-- those tables ever need direct dashboard reads (today they're written via server-side controllers).
--
-- safety: enable + create policy IF NOT EXISTS is idempotent. no DROP, no DELETE, no data change.

alter table public.bot_guild_configs       enable row level security;
alter table public.bot_guild_panels        enable row level security;
alter table public.script_outbound_messages enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'bot_guild_configs' and policyname = 'deny_all_bot_guild_configs'
  ) then
    create policy "deny_all_bot_guild_configs" on public.bot_guild_configs
      for all using (false) with check (false);
  end if;

  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'bot_guild_panels' and policyname = 'deny_all_bot_guild_panels'
  ) then
    create policy "deny_all_bot_guild_panels" on public.bot_guild_panels
      for all using (false) with check (false);
  end if;

  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'script_outbound_messages' and policyname = 'deny_all_script_outbound_messages'
  ) then
    create policy "deny_all_script_outbound_messages" on public.script_outbound_messages
      for all using (false) with check (false);
  end if;
end $$;
