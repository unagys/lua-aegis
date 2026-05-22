-- !!! 083: enable RLS deny_all on reward family tables !!! \\
-- - tables created by migrations 045 / 046 / 047 / 049 (rewards, reward_clicks, reward_completions, - \\
-- - reward_postbacks, reward_blacklist) and later additions (reward_checkpoints, reward_signal_log,  - \\
-- - reward_provider_credentials) shipped WITHOUT row-level security enabled. unlike the rest of the  - \\
-- - schema which uses `deny_all` policies + service_role bypass. functionally fine today because     - \\
-- - all access is via the next.js api with the service_role key, but defense-in-depth: if an anon    - \\
-- - or authenticated key ever leaks (SDK exposure bug, log leak, etc) the reward family is wide open - \\
-- - to enumeration. visitor PII surface includes discord_ids, hashed IPs, click_tokens, hwid_hashes. - \\
-- -                                                                                                   - \\
-- - applying the same pattern as 001_initial.sql: ENABLE RLS + a FOR ALL USING (false) policy.        - \\
-- - service_role bypasses RLS in Supabase so api routes continue working unchanged.                    - \\
-- - if you ever add anon-readable views (e.g. public stats), it must be via a security-definer        - \\
-- - function with its own auth check, NOT by relaxing this policy.                                     - \\

ALTER TABLE public.rewards                      ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_rewards"                ON public.rewards                      FOR ALL USING (false);

ALTER TABLE public.reward_checkpoints           ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_reward_checkpoints"     ON public.reward_checkpoints           FOR ALL USING (false);

ALTER TABLE public.reward_clicks                ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_reward_clicks"          ON public.reward_clicks                FOR ALL USING (false);

ALTER TABLE public.reward_completions           ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_reward_completions"     ON public.reward_completions           FOR ALL USING (false);

ALTER TABLE public.reward_postbacks             ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_reward_postbacks"       ON public.reward_postbacks             FOR ALL USING (false);

ALTER TABLE public.reward_blacklist             ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_reward_blacklist"       ON public.reward_blacklist             FOR ALL USING (false);

ALTER TABLE public.reward_signal_log            ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_reward_signal_log"      ON public.reward_signal_log            FOR ALL USING (false);

ALTER TABLE public.reward_provider_credentials  ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_reward_provider_creds"  ON public.reward_provider_credentials  FOR ALL USING (false);
