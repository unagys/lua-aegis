#!/usr/bin/env node
// - apply the billing migration (114_payments.sql) idempotently. every statement is IF NOT EXISTS, - \\
// - so re-running on each deploy is a no-op. run from lua-aegis/: node scripts/db_migrate_billing.js - \\
const fs   = require('fs')
const path = require('path')

const __root = path.resolve(__dirname, '..')

async function main() {

  require('@next/env').loadEnvConfig(__root, false)

  const url = process.env.DATABASE_URL
  if (!url) {
    console.log('[ - MIGRATE - ] DATABASE_URL not set — skipping billing migration')
    process.exit(0)
  }

  const sql = fs.readFileSync(path.join(__root, 'core/database/migrations/114_payments.sql'), 'utf8')

  const { Client } = require('pg')
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
  await client.connect()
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
