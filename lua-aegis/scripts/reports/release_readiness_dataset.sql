-- - release readiness measurements captured on 2026-07-28, stored so the dashboard can query them - \\

drop table if exists release_gate;
drop table if exists blocker;
drop table if exists selftest_suite;
drop table if exists measurement;

create table release_gate (
  gate        text    not null,
  system      text    not null,
  state       text    not null,
  state_rank  integer not null,
  evidence    text    not null
);

create table blocker (
  blocker        text    not null,
  title          text    not null,
  area           text    not null,
  status         text    not null,
  severity_rank  integer not null,
  blocks_release text    not null,
  next_action    text    not null
);

create table selftest_suite (
  suite             text    not null,
  system            text    not null,
  script            text    not null,
  assertions_passed integer not null,
  assertions_failed integer not null,
  scenarios_covered text    not null
);

-- - measurements that are not derivable from the tables above - \\
create table measurement (
  metric text    not null,
  value  integer not null,
  method text    not null
);

insert into release_gate (gate, system, state, state_rank, evidence) values
  ('TypeScript project check clean',           'Both',       'Pass',       1, 'npx tsc --noEmit -p tsconfig.json exited 0 after the fixes'),
  ('Controller deep self-tests green',         'Both',       'Pass',       1, '81 of 81 assertions passed across the three suites'),
  ('Storefront product schema migrated',       'Storefront', 'Pass',       1, 'Migration 128_store_products_project applied to production; all three tiers render their project'),
  ('Gateway credential failure is observable', 'Storefront', 'Pass',       1, 'Checkout returns 503 GATEWAY_CREDENTIALS_UNREADABLE; payments page shows Needs reconnect'),
  ('Seller legal disclosure present',          'Storefront', 'Pass',       1, 'Buyer store renders the platform-terms fallback note'),
  ('Secret master key configured',             'Storefront', 'Pass',       1, '/system/health reports secrets=true; all three stored gateway credential rows decrypt to state=ok'),
  ('A real sandbox payment completed end to end','Storefront','Pass',      1, 'PayPal sandbox order 73V271021F305981B: approved, captured, webhook verified, key minted, claim page served'),
  ('Webhook refuses to mint on a declined card','Storefront','Pass',       1, 'Card 4111111111111111 returned INSTRUMENT_DECLINED; the webhook landed 200 and left the order pending with no key'),
  ('Feature code tracked and deployable',      'Both',       'Blocked',    3, '92 untracked paths; the deploy pipeline runs git reset --hard, so the code never ships'),
  ('Demo seed data removed from production',   'Both',       'Blocked',    3, 'Demo Discord identifiers in the 9000000000000001xx range are still present'),
  ('PayPal webhook auto-registration verified','Storefront', 'Pass',       1, 'register_webhook created webhook 8CX47223JW380372P against the live PayPal sandbox API'),
  ('Stripe webhook auto-registration verified','Storefront', 'Unverified', 2, 'Request shapes pass Stripe''s official OpenAPI spec via stripe-mock, but never run against a real Stripe account behind the WAF');

insert into blocker (blocker, title, area, status, severity_rank, blocks_release, next_action) values
  ('B1', 'Storefront products missing their project link',                  'Storefront',      'Resolved',      3, 'No longer', 'None - migration applied and re-verified in the browser'),
  ('B2', 'Feature code untracked while deploy resets the tree',             'Release process', 'Open',          5, 'Yes',       'Owner decides what to commit; nothing was committed or pushed during this assessment'),
  ('B3', 'No payment has ever completed',                                   'Storefront',      'Resolved',      5, 'No longer', 'None - a real PayPal sandbox payment completed and minted a key'),
  ('B4', 'Demo seed data present in the production database',               'Production data', 'Open',          4, 'Yes',       'Explicit approval needed - the teardown is destructive and would remove the evidence tenant'),
  ('B5', 'Seller store showed platform legal terms as the seller''s own',   'Storefront',      'Resolved',      3, 'No longer', 'None - disclosure note added and captured in the report'),
  ('B6', 'Stripe webhook auto-registration unverified behind the WAF',      'Storefront',      'Partly closed', 4, 'Yes',       'PayPal half proven live; Stripe needs a real test key and a WAF check on the callback route'),
  ('B7', 'Secret master key was absent so gateways could not decrypt',      'Storefront',      'Resolved',      4, 'No longer', 'None - the master key is configured and every stored gateway row decrypts');

insert into selftest_suite (suite, system, script, assertions_passed, assertions_failed, scenarios_covered) values
  ('Storefront checkout and gateways', 'Storefront',     'scripts/__store_deep_selftest.ts',  36, 0, 'Five gateways, forged signatures, double-mint race, capacity park and release, amount tampering, refund revoke, Tebex validation handshake'),
  ('Invite rewards and payouts',       'Invite Rewards', 'scripts/__invite_deep_selftest.ts', 37, 0, 'Tier resolution, claim eligibility, duplicate and self-invite guards, payout ledger arithmetic, settlement path'),
  ('Stripe API contract',              'Storefront',     'scripts/__stripe_spec_verify.ts',    8, 0, 'Credential validation, webhook endpoint list create and delete, event name validity, checkout session creation, all against Stripe''s official OpenAPI spec');

insert into measurement (metric, value, method) values
  ('typescript_errors',      0, 'npx tsc --noEmit -p tsconfig.json inside lua-aegis, tsbuildinfo removed first'),
  ('systems_deployed',       0, 'Live probe: 404 on luaegis.net feature routes, 401 on api.luaegis.net'),
  ('systems_total',          2, 'Invite Rewards and Storefront'),
  ('store_orders_completed', 1, 'select count(*) from public.store_orders where status = ''completed'' on production Supabase'),
  ('gateways_proven_live',   1, 'PayPal sandbox proven end to end; Stripe spec-verified only; Midtrans and Xendit unproven'),
  ('assertions_passed',     81, 'Storefront 36, Invite Rewards 37, Stripe contract 8');
