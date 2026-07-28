-- - 130 — storefront hub banner. the painting behind the seller's lockup on /store/[account_uuid] was a  - \\
-- - shipped platform asset, identical for every seller. brand_banner_url lets an owner put their own art  - \\
-- - there; null keeps the default painting, so every existing store renders exactly as before.            - \\
-- -                                                                                                          - \\
-- - like brand_logo_url this holds the SERVE url for the R2 object at store-banners/{account_id} (with a   - \\
-- - ?v= stamp), written by the banner upload controller — the bytes never live in postgres.                - \\
-- -                                                                                                          - \\
-- - additive only — one nullable column, no drops, no backfill, no data mutation.                          - \\
-- - run `npm run db:backup` before applying, per the repo's database-safety rule.                           - \\

alter table public.store_config add column if not exists brand_banner_url text null;
