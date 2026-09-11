#!/usr/bin/env node
// - apply the billing migration (114_payments.sql) idempotently. every statement is IF NOT EXISTS, - \\
// - so re-running on each deploy is a no-op. run from lua-aegis/: node scripts/db_migrate_billing.js - \\
const fs   = require('fs')
const path = require('path')

const __root = path.resolve(__dirname, '..')
const __payments_column_contract = new Map([
  ['id',              { type: 'uuid',        nullable: 'NO',  default: /gen_random_uuid\(\)$/ }],
  ['provider',        { type: 'text',        nullable: 'NO',  default: /^'paypal'::text$/ }],
  ['type',            { type: 'text',        nullable: 'NO' }],
  ['order_id',        { type: 'text',        nullable: 'YES' }],
  ['subscription_id', { type: 'text',        nullable: 'YES' }],
  ['provider_txn_id', { type: 'text',        nullable: 'YES' }],
  ['account_id',      { type: 'uuid',        nullable: 'NO' }],
  ['plan',            { type: 'text',        nullable: 'NO' }],
  ['months',          { type: 'int4',        nullable: 'YES' }],
  ['duration_days',   { type: 'int4',        nullable: 'NO' }],
  ['amount_cents',    { type: 'int4',        nullable: 'NO' }],
  ['currency',        { type: 'text',        nullable: 'NO',  default: /^'usd'::text$/ }],
  ['status',          { type: 'text',        nullable: 'NO',  default: /^'created'::text$/ }],
  ['created_at',      { type: 'timestamptz', nullable: 'NO',  default: /^now\(\)$/ }],
  ['updated_at',      { type: 'timestamptz', nullable: 'NO',  default: /^now\(\)$/ }],
])
const __payments_index_contract = new Map([
  ['payments_order_id_uidx',        /^create unique index payments_order_id_uidx on public\.payments using btree \(order_id\) where \(order_id is not null\)$/],
  ['payments_provider_txn_id_uidx', /^create unique index payments_provider_txn_id_uidx on public\.payments using btree \(provider_txn_id\) where \(provider_txn_id is not null\)$/],
  ['payments_account_created_idx',  /^create index payments_account_created_idx on public\.payments using btree \(account_id, created_at desc\)$/],
  ['payments_subscription_idx',     /^create index payments_subscription_idx on public\.payments using btree \(subscription_id\) where \(subscription_id is not null\)$/],
])

async function __payments_schema_ready(client) {

  const existing = await client.query(
    "select count(*)::int as n from information_schema.tables where table_schema='public' and table_name='payments'",
  )
  if (existing.rows[0].n === 0) return false

  const columns = await client.query(
    "select column_name, udt_name, is_nullable, column_default from information_schema.columns where table_schema='public' and table_name='payments'",
  )
  const actual_columns = new Map(columns.rows.map(row => [row.column_name, row]))
  for (const [name, expected] of __payments_column_contract) {
    const actual         = actual_columns.get(name)
    const actual_default = String(actual?.column_default ?? '').toLowerCase()
    if (!actual || actual.udt_name !== expected.type || actual.is_nullable !== expected.nullable
        || (expected.default && !expected.default.test(actual_default))) {
      throw new Error(`payments schema contract mismatch at column ${name}`)
    }
  }

  const constraints = await client.query(
    `select c.contype,
            c.confdeltype,
            c.confrelid = 'public.accounts'::regclass as references_accounts,
            array(select a.attname::text
                    from unnest(c.conkey) with ordinality as k(attnum, position)
                    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
                   order by k.position) as local_columns,
            array(select a.attname::text
                    from unnest(c.confkey) with ordinality as k(attnum, position)
                    join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum
                   order by k.position) as referenced_columns
       from pg_constraint c
      where c.conrelid = 'public.payments'::regclass`,
  )
  const same_columns = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected)
  if (!constraints.rows.some(row => row.contype === 'p' && same_columns(row.local_columns, ['id']))
      || !constraints.rows.some(row => row.contype === 'f'
        && row.references_accounts === true
        && row.confdeltype === 'c'
        && same_columns(row.local_columns, ['account_id'])
        && same_columns(row.referenced_columns, ['id']))) {
    throw new Error('payments schema contract mismatch at primary or account constraint')
  }

  const indexes = await client.query(
    "select indexname, indexdef from pg_indexes where schemaname='public' and tablename='payments'",
  )
  const actual_indexes = new Map(indexes.rows.map(row => [
    row.indexname,
    String(row.indexdef).toLowerCase().replace(/\s+/g, ' ').trim(),
  ]))
  for (const [name, expected] of __payments_index_contract) {
    if (!expected.test(actual_indexes.get(name) ?? '')) {
      throw new Error(`payments schema contract mismatch at index ${name}`)
    }
  }

  return true

}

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

  if (await __payments_schema_ready(client)) {
    await client.end()
    console.log('[ - MIGRATE - ] billing migration already applied — payments table ready')
    return
  }

  await client.query(sql)

  const ready = await __payments_schema_ready(client)
  await client.end()

  if (!ready) throw new Error('payments table missing after migration')
  console.log('[ - MIGRATE - ] billing migration applied — payments table ready')

}

main().catch(err => {
  console.error(`[ - MIGRATE - ] failed: ${err.message}`)
  process.exit(1)
})
