-- lua-aegis — widen invite_codes.plan_type CHECK to allow plan 4 (max)
-- the original constraint from migration 002 only allowed (1, 2, 3) — starter / pro / business.
-- the codebase has since been extended to four plans (starter / pro / pro_plus / max) and the
-- controller maps max → 4. without this widening, `/invite generate plan:max` returns 500 because
-- the insert violates the CHECK constraint. no data-loss risk: existing rows (1/2/3) still pass.

ALTER TABLE public.invite_codes
  DROP CONSTRAINT IF EXISTS invite_codes_plan_type_check;

ALTER TABLE public.invite_codes
  ADD  CONSTRAINT invite_codes_plan_type_check CHECK (plan_type IN (1, 2, 3, 4));
