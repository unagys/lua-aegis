#!/usr/bin/env node
// - apply the billing migration (114_payments.sql) idempotently. every statement is IF NOT EXISTS, - \\
// - so re-running on each deploy is a no-op. run from lua-aegis/: node scripts/db_migrate_billing.js - \\
const fs   = require('fs')
const path = require('path')

const __root = path.resolve(__dirname, '..')

async function main() {

  require('@next/env').loadEnvConfig(__root, false)

  // - SUPABASE_DB_URL wins: the app schema lives on Supabase; DATABASE_URL may point at a different  - \\
  // - postgres (see reference_supabase_project_databaseurl_gotcha).                                  - \\
  const url = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL
  if (!url) {
    console.log('[ - MIGRATE - ] SUPABASE_DB_URL / DATABASE_URL not set — skipping billing migration')
    process.exit(0)
  }

  const sql = fs.readFileSync(path.join(__root, 'core/database/migrations/114_payments.sql'), 'utf8')

  const { Client } = require('pg')
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
  await client.connect()

  // - wrong-DB guard: payments references public.accounts. if this postgres has no accounts table,  - \\
  // - it is NOT the app schema — soft-skip (with a loud log) instead of failing the whole deploy.    - \\
  const guard = await client.query(
    "select count(*)::int as n from information_schema.tables where table_schema='public' and table_name='accounts'",
  )
  if (guard.rows[0].n !== 1) {
    console.log('[ - MIGRATE - ] connected DB has no public.accounts — not the app schema, skipping. apply 114_payments.sql to the Supabase project manually (or set SUPABASE_DB_URL).')
    await client.end()
    process.exit(0)
  }

  await client.query(sql)

  const check = await client.query(
    "select count(*)::int as n from information_schema.tables where table_schema='public' and table_name='payments'",
  )
  await client.end()

  if (check.rows[0].n !== 1) throw new Error('payments table missing after migration')
  console.log('[ - MIGRATE - ] billing migration applied — payments table ready')

}

main().catch(err => {
  console.error(`[ - MIGRATE - ] failed: ${err.message}`)
  process.exit(1)
})
