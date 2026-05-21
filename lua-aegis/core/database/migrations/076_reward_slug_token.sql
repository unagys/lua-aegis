-- =========================================================
-- 076_reward_slug_token.sql
-- =========================================================
-- - rewards.slug_token — opaque 32-hex identifier the visitor's API calls travel under. the human - \\
-- - facing /ad-reward/<slug> page URL stays unchanged (dashboard generates shareable links from   - \\
-- - it), but every encrypted reward API call goes to /api/v3/r/<slug_token>/* so the network tab   - \\
-- - never reveals the reward's real slug (which contains the owner-supplied name).                  - \\
-- -                                                                                                   - \\
-- - generated at insert time (random 16 bytes → 32-hex). not derived from slug — random so an         - \\
-- - attacker who learns one slug_token can't predict another. indexed UNIQUE for /b lookup.            - \\

-- !!! 1. add the column nullable, backfill, then enforce NOT NULL + UNIQUE !!! \\

alter table public.rewards
  add column if not exists slug_token text;

-- - backfill existing rows with fresh random 32-hex tokens. encode(gen_random_bytes(16), 'hex')    - \\
-- - is the same shape every other 32-hex token in the codebase uses (start_token, etc.).            - \\
update public.rewards
   set slug_token = encode(gen_random_bytes(16), 'hex')
 where slug_token is null;

alter table public.rewards
  alter column slug_token set not null;

create unique index if not exists idx_rewards_slug_token
  on public.rewards (slug_token);
