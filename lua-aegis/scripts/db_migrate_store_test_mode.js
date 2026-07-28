#!/usr/bin/env node
// - apply the storefront test-mode migration (129_store_test_mode.sql) idempotently. every statement is - \\
// - additive + IF NOT EXISTS, so re-running on each deploy is a no-op. the app writes store_orders.is_test - \\
// - on every checkout, so this has to land BEFORE the new code serves traffic.                            - \\
// - run from lua-aegis/: node scripts/db_migrate_store_test_mode.js                                       - \\
const fs   = require('fs')
const path = require('path')

const __root = path.resolve(__dirname, '..')

async function main() {

  require('@next/env').loadEnvConfig(__root, false)

  // - SUPABASE_DB_URL wins: the app schema lives on Supabase; DATABASE_URL may point at a different - \\
  // - postgres. same precedence as the billing migration script.                                     - \\
  const url = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL
  if (!url) {
    console.log('[ - MIGRATE - ] SUPABASE_DB_URL / DATABASE_URL not set — skipping store test-mode migration')
    process.exit(0)
  }

  const sql = fs.readFileSync(path.join(__root, 'core/database/migrations/129_store_test_mode.sql'), 'utf8')

  const { Client } = require('pg')
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
  await client.connect()

  // - wrong-DB guard: both columns hang off the storefront tables. no store_orders here means this is - \\
  // - not the app schema — soft-skip loudly instead of failing a deploy.                               - \\
  const guard = await client.query(
    "select count(*)::int as n from information_schema.tables where table_schema='public' and table_name='store_orders'",
  )
  if (guard.rows[0].n !== 1) {
    console.log('[ - MIGRATE - ] connected DB has no public.store_orders — not the app schema, skipping. apply 129_store_test_mode.sql to the Supabase project manually (or set SUPABASE_DB_URL).')
    await client.end()
    process.exit(0)
  }

  await client.query(sql)

  const check = await client.query(
    "select count(*)::int as n from information_schema.columns where table_schema='public' and ((table_name='store_orders' and column_name='is_test') or (table_name='store_config' and column_name='preview_token'))",
  )
  await client.end()

  if (check.rows[0].n !== 2) throw new Error('store test-mode columns missing after migration')
  console.log('[ - MIGRATE - ] store test-mode migration applied — store_orders.is_test + store_config.preview_token ready')

}

main().catch(err => {
  console.log('[ - MIGRATE - ] failed:', err.message)
  process.exit(1)
})
