-- lua-aegis — add used_at timestamp to invite_codes
-- run this in: supabase dashboard → sql editor → new query
-- !!! adds used_at (unix bigint) column to existing invite_codes table !!! \\

ALTER TABLE public.invite_codes
  ADD COLUMN IF NOT EXISTS used_at BIGINT;
