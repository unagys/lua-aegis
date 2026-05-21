-- lua-aegis — invite_codes schema redesign
-- run this against an existing Supabase instance via SQL Editor
-- !!! drops the old invite_codes table and recreates it — existing codes are lost !!! \\

-- =========================================================
-- drop old table
-- =========================================================

DROP TABLE IF EXISTS public.invite_codes CASCADE;

-- =========================================================
-- new invite_codes table
-- plan_type: 1 = starter, 2 = pro, 3 = business
-- created_at: unix epoch (bigint)
-- created_by: discord snowflake id (text)
-- =========================================================

CREATE TABLE IF NOT EXISTS public.invite_codes (
  uuid        UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_code TEXT    UNIQUE NOT NULL,
  used        BOOLEAN NOT NULL DEFAULT false,
  used_by     UUID    REFERENCES public.accounts(id) ON DELETE SET NULL,
  created_at  BIGINT  NOT NULL,
  plan_type   INT     NOT NULL CHECK (plan_type IN (1, 2, 3)),
  created_by  TEXT    NOT NULL
);

ALTER TABLE public.invite_codes DISABLE ROW LEVEL SECURITY;
