import test                         from 'node:test'
import assert                       from 'node:assert/strict'
import { readFile }                 from 'node:fs/promises'
import { fileURLToPath }            from 'node:url'
import { estimate_affiliate_commission,
         estimate_standard_referral } from '@/lib/referral/affiliate_math'

test('standard rewards include base credit, obfuscations, and reached milestones', () => {
  const result = estimate_standard_referral(5)
  assert.equal(result.base_credit_cents, 500)
  assert.equal(result.milestone_credit_cents, 500)
  assert.equal(result.total_credit_cents, 1000)
  assert.equal(result.bonus_obfuscations, 50)
  assert.deepEqual(result.reached_milestones, [3, 5])
})

test('affiliate commission uses the discounted first captured payment', () => {
  assert.equal(estimate_affiliate_commission(1, 5, 1), 0.4)
  assert.equal(estimate_affiliate_commission(1, 5, 3), 1.4)
})

test('affiliate calculator never estimates more than three payments', () => {
  assert.equal(
    estimate_affiliate_commission(8, 18, 4),
    estimate_affiliate_commission(8, 18, 3),
  )
})

test('affiliate migration keeps money operations idempotent and server-only', async () => {
  const migration_path = fileURLToPath(new URL('../core/database/migrations/133_affiliate_program.sql', import.meta.url))
  const payment_limit_path = fileURLToPath(new URL('../core/database/migrations/136_affiliate_absolute_payment_limit.sql', import.meta.url))
  const sql            = await readFile(migration_path, 'utf8')
  const payment_limit  = await readFile(payment_limit_path, 'utf8')

  assert.match(sql, /constraint referral_commissions_payment_uniq unique \(payment_id\)/)
  assert.match(sql, /referral_cash_ledger_idem_uidx/)
  assert.match(sql, /referral_cash_ledger_append_only_trigger/)
  assert.match(sql, /before update or delete on public\.referral_cash_ledger/)
  assert.match(sql, /referral_payouts_one_pending_uidx/)
  assert.match(sql, /for update/)
  assert.match(sql, /enable row level security/)
  assert.match(sql, /revoke all on public\.referral_commissions\s+from public, anon, authenticated/)
  assert.match(sql, /payer_identity_hash/)
  assert.match(sql, /payer_email_hash/)
  assert.match(sql, /recurring_amount_cents/)
  assert.match(sql, /v_sequence > least\(greatest\(coalesce\(p_payment_limit, 3\), 1\), 3\)/)
  assert.match(sql, /v_wallet\.balance_cents - v_unmatured/)
  assert.match(sql, /when p_action = 'suspend'\s+and v_current = 'verified'/)
  assert.match(sql, /v_affiliate_status = 'suspended'[\s\S]*v_risk := 'affiliate_suspended'/)
  assert.match(sql, /destination_matches_referral_payer/)
  assert.match(sql, /p_action = 'approve'[\s\S]*v_cleared < greatest\(p_required_customers, 1\)/)
  assert.match(sql, /payer_identity_hash is not null or v_payment\.payer_email_hash is not null/)
  assert.match(sql, /referred\.discord_id = referrer\.discord_id[\s\S]*self_referral_identity/)
  assert.match(sql, /v_milestone := coalesce\(v_milestone, 0\)/)
  assert.match(sql, /p_status = 'paid'[\s\S]*provider_ref_required/)
  assert.ok(sql.indexOf("'self_payer_identity'") < sql.indexOf("if v_event.status in ('pending', 'reversed')"))
  assert.doesNotMatch(sql, /payer_email_raw|checkout_ip_raw|payer_id_raw/)
  assert.doesNotMatch(sql, /\bdrop\s+(table|column)|\btruncate\b/i)
  assert.match(payment_limit, /select count\(\*\) \+ 1 into v_sequence[\s\S]*where referral_event_id = v_event\.id;/)
  assert.doesNotMatch(payment_limit, /status <> 'reversed'/)
  assert.doesNotMatch(payment_limit, /\bdrop\s+(table|column)|\btruncate\b/i)
})

test('cancelled checkouts restore reserved perks once and cannot be captured afterward', async () => {
  const migration_path  = fileURLToPath(new URL('../core/database/migrations/133_affiliate_program.sql', import.meta.url))
  const payments_path   = fileURLToPath(new URL('../core/database/dal/payments.ts', import.meta.url))
  const middleware_path = fileURLToPath(new URL('../middleware.ts', import.meta.url))
  const migration       = await readFile(migration_path, 'utf8')
  const payments        = await readFile(payments_path, 'utf8')
  const middleware      = await readFile(middleware_path, 'utf8')

  assert.match(migration, /function public\.referral_cancel_checkout/)
  assert.match(migration, /status = 'created'[\s\S]*for update/)
  assert.match(migration, /referral_credit_cents\s+= referral_credit_cents \+ greatest/)
  assert.match(migration, /first_purchase_discount_pct = greatest/)
  assert.match(payments, /\.eq\('status', 'created'\)/)
  assert.match(middleware, /checkout\\\/\(create\|capture\|cancel\)/)
})

test('subscription referral pricing reconciles the discounted first cycle and full renewals', async () => {
  const create_path  = fileURLToPath(new URL('../controller/v3/billing/v3.billing_subscription_create.controller.ts', import.meta.url))
  const webhook_path = fileURLToPath(new URL('../controller/v3/billing/v3.billing_paypal_webhook.controller.ts', import.meta.url))
  const create       = await readFile(create_path, 'utf8')
  const webhook      = await readFile(webhook_path, 'utf8')

  assert.match(create, /PAYPAL_PLAN_PRO_REFERRAL/)
  assert.match(create, /recurring_amount_cents: __recurring_cents/)
  assert.match(create, /discount_pct\s+: __reserved\.discount_pct/)
  assert.match(webhook, /base\.status === 'created'/)
  assert.match(webhook, /base\.recurring_amount_cents \?\? base\.amount_cents/)
})

test('operator responses omit stored payout secrets and paid settlements require a provider reference', async () => {
  const dal_path        = fileURLToPath(new URL('../core/database/dal/referral_affiliates.ts', import.meta.url))
  const controller_path = fileURLToPath(new URL('../controller/v3/sync/v3.affiliate.controller.ts', import.meta.url))
  const dal             = await readFile(dal_path, 'utf8')
  const controller      = await readFile(controller_path, 'utf8')

  assert.match(dal, /__affiliate_safe_columns/)
  assert.doesNotMatch(dal.match(/const __affiliate_safe_columns =[^\n]+/)?.[0] ?? '', /encrypted|_hash/)
  assert.match(controller, /input\.status === 'paid'.*input\.provider_ref\.trim\(\)\.length < 3/)
})

test('webhook failures stay retryable and refund reversal precedes the payment transition', async () => {
  const webhook_path = fileURLToPath(new URL('../controller/v3/billing/v3.billing_paypal_webhook.controller.ts', import.meta.url))
  const payments_path = fileURLToPath(new URL('../core/database/dal/payments.ts', import.meta.url))
  const refund_migration_path = fileURLToPath(new URL('../core/database/migrations/135_atomic_payment_refund.sql', import.meta.url))
  const webhook       = await readFile(webhook_path, 'utf8')
  const payments      = await readFile(payments_path, 'utf8')
  const refund_migration = await readFile(refund_migration_path, 'utf8')

  assert.ok(webhook.indexOf("referral_reverse_payment(recorded.id, 'paypal_refund')") < webhook.indexOf('payment_finalize_refund(recorded.id)'))
  assert.doesNotMatch(webhook, /referral_reverse_payment\([^\n]+\.catch/)
  assert.match(webhook, /err_response\('Webhook processing failed', 'INTERNAL'\), \{ status: 500 \}/)
  assert.match(webhook, /payment_by_provider_txn_id\(sale_id\)/)
  assert.match(payments, /function payment_by_provider_txn_id/)
  assert.match(payments, /rpc\('billing_finalize_refund'/)
  assert.match(refund_migration, /from public\.payments[\s\S]*for update/)
  assert.match(refund_migration, /from public\.accounts where id = v_payment\.account_id for update/)
  assert.match(refund_migration, /referral_credit_cents = referral_credit_cents \+ greatest/)
  assert.match(refund_migration, /if v_payment\.status = 'refunded'[\s\S]*'already', true/)
  assert.doesNotMatch(refund_migration, /\bdrop\s+(table|column)|\btruncate\b/i)
})

test('affiliate application source URLs are limited to HTTP and HTTPS', async () => {
  const controller_path = fileURLToPath(new URL('../controller/v3/referrals/v3.referral_affiliate.controller.ts', import.meta.url))
  const controller      = await readFile(controller_path, 'utf8')

  assert.match(controller, /protocol === 'https:' \|\| protocol === 'http:'/)
  assert.match(controller, /source_url\s+: __source_url_schema\.nullable\(\)\.optional\(\)/)
})
