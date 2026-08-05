#!/usr/bin/env node

import assert                         from 'node:assert/strict'
import { readFile }                   from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path                           from 'node:path'

const __module_path = process.env.PGLITE_MODULE
if (!__module_path) throw new Error('PGLITE_MODULE must point to the PGlite ESM entry file')

const { PGlite } = await import(pathToFileURL(__module_path).href)
const __root      = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const __migration = await readFile(path.join(__root, 'core/database/migrations/133_affiliate_program.sql'), 'utf8')
const __refund_migration = await readFile(path.join(__root, 'core/database/migrations/135_atomic_payment_refund.sql'), 'utf8')
const __payment_limit_migration = await readFile(path.join(__root, 'core/database/migrations/136_affiliate_absolute_payment_limit.sql'), 'utf8')

const __ids = {
  standard_referrer : '00000000-0000-4000-8000-000000000001',
  standard_customer : '00000000-0000-4000-8000-000000000002',
  cash_referrer     : '00000000-0000-4000-8000-000000000003',
  cash_customer     : '00000000-0000-4000-8000-000000000004',
  operator          : '00000000-0000-4000-8000-000000000005',
  self_payer_customer: '00000000-0000-4000-8000-000000000006',
  suspended_customer: '00000000-0000-4000-8000-000000000007',
  milestone_two      : '00000000-0000-4000-8000-000000000008',
  milestone_three    : '00000000-0000-4000-8000-000000000009',
  milestone_four     : '00000000-0000-4000-8000-000000000010',
  milestone_five     : '00000000-0000-4000-8000-000000000011',
  refund_pending     : '00000000-0000-4000-8000-000000000012',
  refund_matured     : '00000000-0000-4000-8000-000000000013',
  missing_payer      : '00000000-0000-4000-8000-000000000014',
  same_discord       : '00000000-0000-4000-8000-000000000015',
  ip_cluster         : '00000000-0000-4000-8000-000000000016',
  payer_reuse        : '00000000-0000-4000-8000-000000000017',
}

const __payments = {
  standard_first : '10000000-0000-4000-8000-000000000001',
  standard_second: '10000000-0000-4000-8000-000000000002',
  referrer_prior : '10000000-0000-4000-8000-000000000003',
  self_payer     : '10000000-0000-4000-8000-000000000004',
  cash_first     : '20000000-0000-4000-8000-000000000001',
  cash_second    : '20000000-0000-4000-8000-000000000002',
  cash_third     : '20000000-0000-4000-8000-000000000003',
  cash_fourth    : '20000000-0000-4000-8000-000000000004',
  suspended      : '20000000-0000-4000-8000-000000000005',
  cash_fifth     : '20000000-0000-4000-8000-000000000006',
  milestone_two  : '30000000-0000-4000-8000-000000000001',
  milestone_three: '30000000-0000-4000-8000-000000000002',
  milestone_four : '30000000-0000-4000-8000-000000000003',
  milestone_five : '30000000-0000-4000-8000-000000000004',
  milestone_retry: '30000000-0000-4000-8000-000000000005',
  refund_pending  : '40000000-0000-4000-8000-000000000001',
  refund_matured  : '40000000-0000-4000-8000-000000000002',
  missing_payer   : '40000000-0000-4000-8000-000000000003',
  ip_cluster      : '40000000-0000-4000-8000-000000000004',
  payer_reuse     : '40000000-0000-4000-8000-000000000005',
}

const __db = new PGlite()

async function one(sql, params = []) {

  const result = await __db.query(sql, params)
  return result.rows[0] ?? null

}

async function add_account(id, discord_id) {

  await __db.query('insert into public.accounts(id, discord_id) values ($1, $2)', [id, discord_id])

}

async function add_payment(id, account_id, amount_cents, payer_identity_hash, payer_email_hash) {

  await __db.query(`
    insert into public.payments(
      id, type, provider_txn_id, account_id, plan, duration_days, amount_cents,
      currency, status, payer_identity_hash, payer_email_hash, checkout_ip_prefix_hash
    ) values ($1, 'one_time', $2, $3, 'pro', 30, $4, 'USD', 'completed', $5, $6, 'ip-hash')
  `, [id, `txn-${id}`, account_id, amount_cents, payer_identity_hash, payer_email_hash])

}

async function link_customer(referred_id, referrer_id, ip_hash = 'signup-ip') {

  const row = await one(`
    select public.referral_link_new_user($1, $2, 20, 20, 2, $3) result
  `, [referred_id, referrer_id, ip_hash])
  return row.result

}

function fixture_uuid(prefix, index) {

  return `${prefix}-0000-4000-8000-${String(index).padStart(12, '0')}`

}

async function process_payment(referred_id, payment_id) {

  const row = await one(`
    select public.referral_process_payment(
      $1, $2, 100, 10,
      '[{"count":3,"credit_cents":200},{"count":5,"credit_cents":300},{"count":10,"credit_cents":500},{"count":25,"credit_cents":1000}]'::jsonb,
      1000, 3, 30, 3, 10, 5, 20
    ) result
  `, [referred_id, payment_id])
  return row.result

}

async function finalize_refund(payment_id) {

  const row = await one('select public.billing_finalize_refund($1) result', [payment_id])
  return row.result

}

async function account(id) {

  return one('select referral_credit_cents, obf_bonus, first_purchase_discount_pct from public.accounts where id = $1', [id])

}

try {
  await __db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.accounts (
      id uuid primary key default gen_random_uuid(),
      discord_id text,
      referral_code text,
      referred_by uuid references public.accounts(id) on delete set null,
      referral_credit_cents int not null default 0,
      obf_bonus int not null default 0,
      first_purchase_discount_pct int not null default 0,
      expiry_date_unix bigint not null default 0,
      updated_at timestamptz not null default now()
    );
    create table public.payments (
      id uuid primary key default gen_random_uuid(),
      provider text not null default 'paypal',
      type text not null,
      order_id text,
      subscription_id text,
      provider_txn_id text,
      account_id uuid not null references public.accounts(id) on delete cascade,
      plan text not null,
      months int,
      duration_days int not null,
      amount_cents int not null,
      currency text not null default 'USD',
      credit_applied_cents int not null default 0,
      discount_pct int not null default 0,
      status text not null default 'created',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create unique index payments_order_id_uidx on public.payments(order_id) where order_id is not null;
    create unique index payments_provider_txn_id_uidx on public.payments(provider_txn_id) where provider_txn_id is not null;
    create table public.referral_events (
      id uuid primary key default gen_random_uuid(),
      referrer_id uuid not null references public.accounts(id) on delete cascade,
      referred_id uuid not null references public.accounts(id) on delete cascade,
      status text not null default 'pending' check (status in ('pending','qualified','reversed')),
      credit_awarded_cents int not null default 0,
      obf_awarded int not null default 0,
      created_at timestamptz not null default now(),
      qualified_at timestamptz,
      constraint referral_events_referred_uniq unique(referred_id),
      constraint referral_events_no_self check(referrer_id <> referred_id)
    );
  `)

  await __db.exec('begin')
  await __db.exec(__migration)
  await __db.exec(__refund_migration)
  await __db.exec(__payment_limit_migration)
  await __db.exec('commit')
  await __db.exec('begin')
  await __db.exec(__migration)
  await __db.exec(__refund_migration)
  await __db.exec(__payment_limit_migration)
  await __db.exec('commit')

  for (const [index, id] of Object.values(__ids).entries()) await add_account(id, `discord-${index + 1}`)

  await __db.query('update public.accounts set discord_id = $1 where id = $2', ['discord-1', __ids.same_discord])
  const same_discord = await link_customer(__ids.same_discord, __ids.standard_referrer)
  assert.equal(same_discord.linked, false)
  assert.equal(same_discord.reason, 'self_referral_identity')

  const standard_link = await link_customer(__ids.standard_customer, __ids.standard_referrer)
  assert.equal(standard_link.linked, true)
  assert.equal(standard_link.reward_mode, 'standard')
  assert.deepEqual(await account(__ids.standard_customer), {
    referral_credit_cents: 0,
    obf_bonus: 20,
    first_purchase_discount_pct: 20,
  })

  await add_payment(__payments.standard_first, __ids.standard_customer, 400, 'payer-standard', 'email-standard')
  assert.equal((await process_payment(__ids.standard_customer, __payments.standard_first)).processed, true)
  assert.deepEqual(await account(__ids.standard_referrer), {
    referral_credit_cents: 100,
    obf_bonus: 10,
    first_purchase_discount_pct: 0,
  })

  await process_payment(__ids.standard_customer, __payments.standard_first)
  assert.equal((await account(__ids.standard_referrer)).referral_credit_cents, 100)

  const standard_reverse = await one('select public.referral_reverse_payment($1, $2) result', [__payments.standard_first, 'refund'])
  assert.equal(standard_reverse.result.reversed, true)
  assert.deepEqual(await account(__ids.standard_referrer), {
    referral_credit_cents: 0,
    obf_bonus: 0,
    first_purchase_discount_pct: 0,
  })
  await __db.query('update public.accounts set expiry_date_unix = $1 where id = $2', [5_184_000, __ids.standard_customer])
  await __db.query('update public.payments set credit_applied_cents = 75 where id = $1', [__payments.standard_first])
  const finalized_refund = await finalize_refund(__payments.standard_first)
  assert.equal(finalized_refund.ok, true)
  assert.equal(finalized_refund.already, false)
  assert.equal(finalized_refund.credit_restored_cents, 75)
  assert.deepEqual(await one('select expiry_date_unix::int expiry, referral_credit_cents from public.accounts where id = $1', [__ids.standard_customer]), {
    expiry: 2_592_000,
    referral_credit_cents: 75,
  })
  assert.equal((await finalize_refund(__payments.standard_first)).already, true)
  assert.deepEqual(await one('select expiry_date_unix::int expiry, referral_credit_cents from public.accounts where id = $1', [__ids.standard_customer]), {
    expiry: 2_592_000,
    referral_credit_cents: 75,
  })

  await add_payment(__payments.standard_second, __ids.standard_customer, 500, 'payer-standard', 'email-standard')
  await process_payment(__ids.standard_customer, __payments.standard_second)
  assert.equal((await account(__ids.standard_referrer)).referral_credit_cents, 100)

  await add_payment(__payments.referrer_prior, __ids.standard_referrer, 500, null, 'shared-email')
  await link_customer(__ids.self_payer_customer, __ids.standard_referrer)
  await add_payment(__payments.self_payer, __ids.self_payer_customer, 500, null, 'shared-email')
  const self_payer = await process_payment(__ids.self_payer_customer, __payments.self_payer)
  assert.equal(self_payer.reason, 'self_payer_identity')
  assert.equal((await account(__ids.standard_referrer)).referral_credit_cents, 100)

  const milestone_customers = [
    [__ids.milestone_two, __payments.milestone_two],
    [__ids.milestone_three, __payments.milestone_three],
    [__ids.milestone_four, __payments.milestone_four],
    [__ids.milestone_five, __payments.milestone_five],
  ]
  for (const [index, [customer_id, payment_id]] of milestone_customers.entries()) {
    await link_customer(customer_id, __ids.standard_referrer)
    await add_payment(payment_id, customer_id, 500, `milestone-payer-${index}`, `milestone-email-${index}`)
    await process_payment(customer_id, payment_id)
  }
  assert.deepEqual(await account(__ids.standard_referrer), {
    referral_credit_cents: 1000,
    obf_bonus: 50,
    first_purchase_discount_pct: 0,
  })

  await __db.query('update public.accounts set referral_credit_cents = 0 where id = $1', [__ids.standard_referrer])
  const milestone_reverse = await one('select public.referral_reverse_payment($1, $2) result', [__payments.milestone_five, 'refund'])
  assert.equal(milestone_reverse.result.credit_clawback_cents, 400)
  assert.equal((await account(__ids.standard_referrer)).referral_credit_cents, -400)
  await __db.query("update public.payments set status = 'refunded' where id = $1", [__payments.milestone_five])
  await add_payment(__payments.milestone_retry, __ids.milestone_five, 500, 'milestone-payer-retry', 'milestone-email-retry')
  await process_payment(__ids.milestone_five, __payments.milestone_retry)
  assert.deepEqual(await account(__ids.standard_referrer), {
    referral_credit_cents: 0,
    obf_bonus: 50,
    first_purchase_discount_pct: 0,
  })
  await __db.query("update public.referral_events set qualified_at = now() - interval '31 days' where referrer_id = $1 and status = 'qualified'", [__ids.standard_referrer])
  const application = await one(`
    select public.referral_affiliate_apply($1, 'website', 'https://example.com', $2, 5, 30, 30, 2) result
  `, [__ids.standard_referrer, 'A real developer audience with transparent referral promotion.'])
  assert.equal(application.result.ok, true)
  assert.equal(application.result.cleared, 5)
  const rejection = await one(`
    select public.referral_affiliate_review($1, $2, 'reject', 'Audience source needs clarification', 5, 30) result
  `, [__ids.standard_referrer, __ids.operator])
  assert.equal(rejection.result.status, 'rejected')
  const cooldown = await one(`
    select public.referral_affiliate_apply($1, 'website', 'https://example.com', $2, 5, 30, 30, 2) result
  `, [__ids.standard_referrer, 'A revised promotion description that remains within the cooldown.'])
  assert.equal(cooldown.result.reason, 'reapply_cooldown')
  await __db.query("update public.referral_affiliates set rejected_at = now() - interval '31 days' where account_id = $1", [__ids.standard_referrer])
  const reapplication = await one(`
    select public.referral_affiliate_apply($1, 'website', 'https://example.com', $2, 5, 30, 30, 2) result
  `, [__ids.standard_referrer, 'A revised promotion description after the required cooldown period.'])
  assert.equal(reapplication.result.status, 'under_review')
  const approval = await one(`
    select public.referral_affiliate_review($1, $2, 'approve', 'Manual review passed', 5, 30) result
  `, [__ids.standard_referrer, __ids.operator])
  assert.equal(approval.result.status, 'verified')

  await __db.query(`
    insert into public.referral_affiliates(account_id, status, program_version, terms_accepted_at, applied_at, reviewed_at)
    values ($1, 'verified', 2, now(), now(), now())
  `, [__ids.cash_referrer])
  const cash_link = await link_customer(__ids.cash_customer, __ids.cash_referrer)
  assert.equal(cash_link.reward_mode, 'cash')

  const cash_payments = [
    [__payments.cash_first, 8000],
    [__payments.cash_second, 10000],
    [__payments.cash_third, 10000],
    [__payments.cash_fourth, 10000],
  ]
  for (const [id, amount] of cash_payments) {
    await add_payment(id, __ids.cash_customer, amount, 'cash-payer', 'cash-email')
    await process_payment(__ids.cash_customer, id)
  }

  const commission_count = await one('select count(*)::int count, sum(commission_cents)::int total from public.referral_commissions where referrer_id = $1', [__ids.cash_referrer])
  assert.deepEqual(commission_count, { count: 3, total: 2800 })
  assert.deepEqual(await account(__ids.cash_referrer), {
    referral_credit_cents: 0,
    obf_bonus: 10,
    first_purchase_discount_pct: 0,
  })
  assert.equal((await one('select balance_cents::int balance from public.referral_cash_wallets where account_id = $1', [__ids.cash_referrer])).balance, 2800)

  await link_customer(__ids.refund_pending, __ids.cash_referrer)
  await add_payment(__payments.refund_pending, __ids.refund_pending, 10000, 'refund-pending-payer', 'refund-pending-email')
  await process_payment(__ids.refund_pending, __payments.refund_pending)
  await one('select public.referral_reverse_payment($1, $2) result', [__payments.refund_pending, 'refund_before_maturation'])
  assert.equal((await one('select balance_cents::int balance from public.referral_cash_wallets where account_id = $1', [__ids.cash_referrer])).balance, 2800)

  await link_customer(__ids.refund_matured, __ids.cash_referrer)
  await add_payment(__payments.refund_matured, __ids.refund_matured, 10000, 'refund-matured-payer', 'refund-matured-email')
  await process_payment(__ids.refund_matured, __payments.refund_matured)
  await __db.query('update public.referral_commissions set matures_at = now() - interval \'1 day\' where payment_id = $1', [__payments.refund_matured])
  await one('select public.referral_reverse_payment($1, $2) result', [__payments.refund_matured, 'refund_after_maturation'])
  assert.equal((await one('select balance_cents::int balance from public.referral_cash_wallets where account_id = $1', [__ids.cash_referrer])).balance, 2800)

  await link_customer(__ids.missing_payer, __ids.cash_referrer)
  await add_payment(__payments.missing_payer, __ids.missing_payer, 10000, null, null)
  const missing_payer = await process_payment(__ids.missing_payer, __payments.missing_payer)
  assert.equal(missing_payer.quarantined, true)
  assert.equal(missing_payer.risk_reason, 'payer_identity_missing')

  await link_customer(__ids.ip_cluster, __ids.cash_referrer)
  await add_payment(__payments.ip_cluster, __ids.ip_cluster, 10000, 'ip-cluster-payer', 'ip-cluster-email')
  const ip_cluster = await process_payment(__ids.ip_cluster, __payments.ip_cluster)
  assert.equal(ip_cluster.quarantined, true)
  assert.equal(ip_cluster.risk_reason, 'ip_cluster')

  await link_customer(__ids.payer_reuse, __ids.cash_referrer, 'payer-reuse-ip')
  await add_payment(__payments.payer_reuse, __ids.payer_reuse, 10000, 'cash-payer', 'payer-reuse-email')
  const payer_reuse = await process_payment(__ids.payer_reuse, __payments.payer_reuse)
  assert.equal(payer_reuse.quarantined, true)
  assert.equal(payer_reuse.risk_reason, 'payer_identity_reused')

  const payer_destination = await one("select public.referral_payout_request($1, 2000, 2000, 'cipher', 'cash-email', 'ca***@example.com') result", [__ids.cash_referrer])
  assert.equal(payer_destination.result.reason, 'destination_matches_referral_payer')

  const immature = await one("select public.referral_payout_request($1, 2000, 2000, 'cipher', 'destination-hash', 'qa***@example.com') result", [__ids.cash_referrer])
  assert.equal(immature.result.reason, 'not_matured')
  await __db.query("update public.referral_commissions set matures_at = now() - interval '1 day' where referrer_id = $1", [__ids.cash_referrer])

  const below = await one("select public.referral_payout_request($1, 1999, 2000, 'cipher', 'destination-hash', 'qa***@example.com') result", [__ids.cash_referrer])
  assert.equal(below.result.reason, 'below_threshold')
  const payout = await one("select public.referral_payout_request($1, 2800, 2000, 'cipher', 'destination-hash', 'qa***@example.com') result", [__ids.cash_referrer])
  assert.equal(payout.result.ok, true)
  const duplicate_payout = await one("select public.referral_payout_request($1, 2000, 2000, 'cipher', 'destination-hash', 'qa***@example.com') result", [__ids.cash_referrer])
  assert.equal(duplicate_payout.result.reason, 'pending_exists')

  const missing_reference = await one("select public.referral_payout_settle($1, 'paid', '', $2) result", [payout.result.payout_id, __ids.operator])
  assert.equal(missing_reference.result.reason, 'provider_ref_required')
  const settled = await one("select public.referral_payout_settle($1, 'paid', 'PAYPAL-SETTLED-1', $2) result", [payout.result.payout_id, __ids.operator])
  assert.equal(settled.result.ok, true)

  const cash_reverse = await one('select public.referral_reverse_payment($1, $2) result', [__payments.cash_first, 'refund'])
  assert.equal(cash_reverse.result.reversed, true)
  assert.equal((await one('select balance_cents::int balance from public.referral_cash_wallets where account_id = $1', [__ids.cash_referrer])).balance, -800)

  await __db.query("update public.payments set status = 'refunded' where id = $1", [__payments.cash_first])
  await add_payment(__payments.cash_fifth, __ids.cash_customer, 10000, 'cash-payer', 'cash-email')
  const cash_fifth = await process_payment(__ids.cash_customer, __payments.cash_fifth)
  assert.equal(cash_fifth.commissioned, false)
  assert.equal(cash_fifth.reason, 'payment_limit')
  assert.deepEqual(await one('select count(*)::int count, sum(commission_cents)::int total from public.referral_commissions where referred_id = $1', [__ids.cash_customer]), {
    count: 3,
    total: 2800,
  })

  await link_customer(__ids.suspended_customer, __ids.cash_referrer)
  const suspension = await one(`
    select public.referral_affiliate_review($1, $2, 'suspend', 'Risk review required', 5, 30) result
  `, [__ids.cash_referrer, __ids.operator])
  assert.equal(suspension.result.status, 'suspended')
  await add_payment(__payments.suspended, __ids.suspended_customer, 10000, 'new-payer', 'new-email')
  const suspended = await process_payment(__ids.suspended_customer, __payments.suspended)
  assert.equal(suspended.quarantined, true)
  assert.equal(suspended.risk_reason, 'affiliate_suspended')

  const reinstatement = await one(`
    select public.referral_affiliate_review($1, $2, 'reinstate', 'Risk review cleared', 5, 30) result
  `, [__ids.cash_referrer, __ids.operator])
  assert.equal(reinstatement.result.status, 'verified')

  const velocity_referrer = fixture_uuid('50000000', 100)
  await add_account(velocity_referrer, 'discord-velocity-referrer')
  await __db.query(`
    insert into public.referral_affiliates(account_id, status, program_version, terms_accepted_at, applied_at, reviewed_at)
    values ($1, 'verified', 2, now(), now(), now())
  `, [velocity_referrer])
  for (let index = 1; index <= 10; index += 1) {
    const customer_id = fixture_uuid('50000000', index)
    const payment_id  = fixture_uuid('51000000', index)
    await add_account(customer_id, `discord-velocity-${index}`)
    await link_customer(customer_id, velocity_referrer, `velocity-ip-${index}`)
    await add_payment(payment_id, customer_id, 10000, `velocity-payer-${index}`, `velocity-email-${index}`)
    const result = await process_payment(customer_id, payment_id)
    if (index < 10) assert.equal(result.quarantined, false)
    else {
      assert.equal(result.quarantined, true)
      assert.equal(result.risk_reason, 'payment_velocity')
    }
  }

  const refund_rate_referrer = fixture_uuid('60000000', 100)
  await add_account(refund_rate_referrer, 'discord-refund-rate-referrer')
  await __db.query(`
    insert into public.referral_affiliates(account_id, status, program_version, terms_accepted_at, applied_at, reviewed_at)
    values ($1, 'verified', 2, now(), now(), now())
  `, [refund_rate_referrer])
  for (let index = 1; index <= 5; index += 1) {
    const customer_id = fixture_uuid('60000000', index)
    const payment_id  = fixture_uuid('61000000', index)
    await add_account(customer_id, `discord-refund-rate-${index}`)
    await link_customer(customer_id, refund_rate_referrer, `refund-rate-ip-${index}`)
    await add_payment(payment_id, customer_id, 10000, `refund-rate-payer-${index}`, `refund-rate-email-${index}`)
    const result = await process_payment(customer_id, payment_id)
    if (index < 5) assert.equal(result.quarantined, false)
    else {
      assert.equal(result.quarantined, true)
      assert.equal(result.risk_reason, 'refund_rate')
    }
    if (index === 1) {
      await one('select public.referral_reverse_payment($1, $2) result', [payment_id, 'refund_rate_fixture'])
      await finalize_refund(payment_id)
    }
  }

  const ledger = await one('select id from public.referral_cash_ledger where account_id = $1 limit 1', [__ids.cash_referrer])
  await assert.rejects(
    __db.query("update public.referral_cash_ledger set ref = 'tampered' where id = $1", [ledger.id]),
    /append-only/,
  )

  const direct_access = await one(`
    select
      has_table_privilege('anon', 'public.referral_commissions', 'select') anon_select,
      has_table_privilege('authenticated', 'public.referral_payouts', 'select') authenticated_select
  `)
  assert.deepEqual(direct_access, { anon_select: false, authenticated_select: false })

  console.log('[ - AFFILIATE DB SELFTEST - ] migration compiled and all transactional checks passed')
} finally {
  await __db.close()
}
