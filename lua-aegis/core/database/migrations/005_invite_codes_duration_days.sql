-- lua-aegis — add duration_days to invite_codes
-- stores how many days the plan grant lasts per-code (default 30)
-- run in Supabase SQL Editor

ALTER TABLE public.invite_codes
  ADD COLUMN IF NOT EXISTS duration_days INT NOT NULL DEFAULT 30;
