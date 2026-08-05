#!/usr/bin/env node
// - Apply the additive schema required by the 2026-08-01 release before the new server starts. - \\

const fs   = require('fs')
const path = require('path')

const __root = path.resolve(__dirname, '..')
const __migration_files = [
  '130_store_banner.sql',
  '131_invite_reversal.sql',
  '132_loader_debug_perf_split.sql',
  '133_affiliate_program.sql',
  '134_affiliate_fk_indexes.sql',
  '135_atomic_payment_refund.sql',
  '136_affiliate_absolute_payment_limit.sql',
]

async function main() {

  require('@next/env').loadEnvConfig(__root, false)

  const url = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL
  if (!url) throw new Error('SUPABASE_DB_URL / DATABASE_URL is required for the release migration')

  const { Client } = require('pg')
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
  await client.connect()

  try {
    const guard = await client.query(
      "select count(*)::int as n from information_schema.tables where table_schema='public' and table_name in ('store_config','invite_attributions','loader_debug_daily')",
    )
    if (guard.rows[0].n !== 3) {
      throw new Error('connected database is not the Lua Aegis production schema')
    }

    await client.query('begin')
    try {
      for (const file of __migration_files) {
        const sql = fs.readFileSync(path.join(__root, 'core/database/migrations', file), 'utf8')
        await client.query(sql)
        console.log(`[ - MIGRATE - ] applied ${file}`)
      }
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    }

    const columns = await client.query(
      "select count(*)::int as n from information_schema.columns where table_schema='public' and ((table_name='store_config' and column_name='brand_banner_url') or (table_name='invite_attributions' and column_name in ('reversed_at','reverse_reason','ip_prefix_hash','visitor_hash')) or (table_name='invite_wallets' and column_name='clawback_deficit') or (table_name='invite_reward_configs' and column_name in ('max_per_ip_prefix','max_qualify_per_hour')) or (table_name='loader_debug_daily' and column_name in ('loader_s','fps_post_min','fps_post_avg','phases'))) ",
    )
    if (columns.rows[0].n !== 12) throw new Error('release migration column verification failed')

    const reverse_function = await client.query(
      "select count(*)::int as n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='invite_reverse_attribution' and p.pronargs=3",
    )
    if (reverse_function.rows[0].n !== 1) throw new Error('invite reversal function verification failed')

    const affiliate_tables = await client.query(
      "select count(*)::int as n from information_schema.tables where table_schema='public' and table_name in ('referral_affiliates','referral_affiliate_audit','referral_milestone_awards','referral_commissions','referral_cash_wallets','referral_cash_ledger','referral_payouts')",
    )
    if (affiliate_tables.rows[0].n !== 7) throw new Error('affiliate table verification failed')

    const affiliate_columns = await client.query(
      "select count(*)::int as n from information_schema.columns where table_schema='public' and ((table_name='payments' and column_name in ('payer_identity_hash','payer_email_hash','checkout_ip_prefix_hash','recurring_amount_cents')) or (table_name='referral_events' and column_name in ('reward_mode','program_version','qualifying_payment_id','attribution_ip_prefix_hash','base_credit_awarded_cents','milestone_credit_cents','reversed_at','reverse_reason'))) ",
    )
    if (affiliate_columns.rows[0].n !== 12) throw new Error('affiliate column verification failed')

    const affiliate_functions = await client.query(
      "select count(*)::int as n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('referral_link_new_user','referral_process_payment','referral_reverse_payment','referral_affiliate_apply','referral_affiliate_review','referral_commission_release','referral_payout_request','referral_payout_settle','referral_cancel_checkout','referral_cash_ledger_append_only','billing_finalize_refund')",
    )
    if (affiliate_functions.rows[0].n !== 11) throw new Error('affiliate function verification failed')

    const affiliate_indexes = await client.query(
      "select count(*)::int as n from pg_indexes where schemaname='public' and indexname in ('referral_affiliate_audit_actor_idx','referral_commissions_event_idx','referral_commissions_referred_idx','referral_events_qualifying_payment_idx','referral_milestone_awards_event_idx')",
    )
    if (affiliate_indexes.rows[0].n !== 5) throw new Error('affiliate index verification failed')

    console.log('[ - MIGRATE - ] release schema verified')
  } finally {
    await client.end()
  }

}

main().catch(error => {
  console.error(`[ - MIGRATE - ] failed: ${error.message}`)
  process.exit(1)
})
