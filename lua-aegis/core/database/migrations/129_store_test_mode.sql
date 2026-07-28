-- - 129 — storefront test mode. an owner could not rehearse their own store: the public endpoints gate    - \\
-- - on store_config.enabled, so the only way to see a checkout was to publish the store to real buyers.    - \\
-- - preview_token opens the storefront for whoever holds it while enabled stays false.                     - \\
-- -                                                                                                          - \\
-- - store_orders.is_test marks an order that came from a preview session or a sandbox gateway. sandbox       - \\
-- - purchases used to be indistinguishable from real ones and inflated the Sales revenue figure.            - \\
-- -                                                                                                          - \\
-- - additive only — new nullable column + new column with a default, no drops, no data mutation.            - \\
-- - run `npm run db:backup` before applying, per the repo's database-safety rule.                            - \\

alter table public.store_config add column if not exists preview_token text null;

alter table public.store_orders add column if not exists is_test boolean not null default false;

-- - the Sales tab counts real and test orders separately, so both live behind one account-scoped index. - \\
create index if not exists store_orders_account_is_test_idx
  on public.store_orders (account_id, is_test);
