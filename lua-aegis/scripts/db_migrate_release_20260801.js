#!/usr/bin/env node
// - Apply the additive schema required by the 2026-08-01 release before the new server starts. - \\

const fs   = require('fs')
const path = require('path')

const __root = path.resolve(__dirname, '..')
const __migration_files = [
  '130_store_banner.sql',
  '131_invite_reversal.sql',
  '132_loader_debug_perf_split.sql',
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

    console.log('[ - MIGRATE - ] release schema verified')
  } finally {
    await client.end()
  }

}

main().catch(error => {
  console.error(`[ - MIGRATE - ] failed: ${error.message}`)
  process.exit(1)
})
