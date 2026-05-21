-- lua-aegis — backfill expiry_date_unix for paid accounts stuck at 0
-- sets expiry to 30 days from NOW for any paid account that has expiry_date_unix = 0
-- run once in Supabase SQL Editor

UPDATE public.accounts
SET    expiry_date_unix = EXTRACT(EPOCH FROM NOW())::BIGINT + (30 * 24 * 60 * 60),
       updated_at       = NOW()
WHERE  plan             != 'free'
AND    expiry_date_unix  = 0;
