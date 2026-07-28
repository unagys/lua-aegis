-- - 122 — per-store legal copy. the buyer's contract is with the SELLER, not luaegis, so an owner can    - \\
-- - write their own Terms / Privacy for their storefront. both nullable: null = fall back to the platform - \\
-- - /terms + /privacy-policy links the storefront shows today.                                             - \\
-- -                                                                                                          - \\
-- - additive only — no drops, no backfill, no data mutation.                                                - \\

alter table public.store_config add column if not exists tos_text     text null;
alter table public.store_config add column if not exists privacy_text text null;
