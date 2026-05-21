-- lua-aegis — add invite_history JSONB column to accounts table
-- run this in: supabase dashboard → sql editor → new query
-- !!! adds invite_history jsonb[] column — persists redemption log on the account row !!! \\

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS invite_history JSONB NOT NULL DEFAULT '[]'::jsonb;
