-- - 123 — storefront hub branding. the painting on /store/[account_uuid] shows the SELLER's identity     - \\
-- - (logo + store name + what they're selling), not the Lua Aegis lockup. all nullable: an owner who      - \\
-- - sets nothing keeps the plain painting.                                                                 - \\
-- -                                                                                                          - \\
-- - brand_logo_url holds the SERVE url for the R2 object at store-logos/{account_id} (with a ?v= stamp),   - \\
-- - written by the logo upload controller — the bytes never live in postgres.                              - \\
-- -                                                                                                          - \\
-- - additive only — no drops, no backfill, no data mutation.                                               - \\

alter table public.store_config add column if not exists brand_name     text null;
alter table public.store_config add column if not exists brand_product  text null;
alter table public.store_config add column if not exists brand_logo_url text null;
