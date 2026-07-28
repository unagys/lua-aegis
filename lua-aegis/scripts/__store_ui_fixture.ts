// - temp UI fixture: create/destroy a throwaway enabled store so the buyer page can be eyeballed. - \\
// - run: npx tsx --env-file=.env.local scripts/__store_ui_fixture.ts create|destroy - \\

import { writeFileSync, readFileSync } from 'fs'
import { get_supabase }               from '@core/database/supabase'
import { encrypt_secret }             from '@core/crypto/secret_cipher'
import { store_config_upsert,
         store_gateway_upsert,
         store_product_create,
         store_discount_create }      from '@core/database/dal/store'

const __state_file = '/tmp/__store_ui_fixture_account.txt'

async function create(): Promise<void> {

  const sb = get_supabase()
  // - the storefront is gated on a marketplace-capable plan, so a free fixture account renders the - \\
  // - closed shop front instead of the store. seed pro so the buyer surfaces are reachable.         - \\
  const { data: acct, error } = await sb.from('accounts').insert({ username: '__selftest_store_ui__', plan: 'pro' }).select('id').single()
  if (error || !acct) { console.log('account insert failed:', error?.message); process.exit(1) }
  const account = acct.id as string

  const { data: proj } = await sb.from('projects').insert({ owner_id: account, name: '__selftest_project__' }).select('id').single()
  const { data: scr }  = await sb.from('scripts').insert({ project_id: proj!.id, name: '__selftest_script__' }).select('id').single()

  await store_config_upsert(account, { enabled: true, require_discord: false })
  await store_gateway_upsert(account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: 'SB-Mid-server-x' })), mode: 'sandbox', enabled: true })
  await store_gateway_upsert(account, 'stripe',   { credentials: encrypt_secret(JSON.stringify({ secret_key: 'sk_test_x', webhook_secret: 'whsec_x' })), mode: 'sandbox', enabled: true })
  await store_product_create({ account_id: account, project_id: proj!.id, script_id: null, label: '7 Days',   duration_days: 7,    amount_cents: 5000,  currency: 'IDR', active: true, sort_order: 0 })
  await store_product_create({ account_id: account, project_id: proj!.id, script_id: null, label: '30 Days',  duration_days: 30,   amount_cents: 15000, currency: 'IDR', active: true, sort_order: 1 })
  await store_product_create({ account_id: account, project_id: proj!.id, script_id: null, label: 'Lifetime', duration_days: null, amount_cents: 45000, currency: 'IDR', active: true, sort_order: 2 })
  await store_discount_create({ account_id: account, code: 'HALFOFF', kind: 'percent', amount: 50, bonus_days: 0, max_redemptions: null, expires_at: null, active: true })

  writeFileSync(__state_file, account)
  console.log('fixture account:', account)
  process.exit(0)

}

async function destroy(): Promise<void> {

  const sb = get_supabase()
  const account = readFileSync(__state_file, 'utf8').trim()
  await sb.from('store_orders').delete().eq('account_id', account)
  await sb.from('store_discounts').delete().eq('account_id', account)
  await sb.from('store_products').delete().eq('account_id', account)
  await sb.from('store_gateways').delete().eq('account_id', account)
  await sb.from('store_config').delete().eq('account_id', account)
  await sb.from('unused_keys').delete().eq('owner_id', account)
  const { data: projs } = await sb.from('projects').select('id').eq('owner_id', account)
  for (const p of projs ?? []) {
    await sb.from('scripts').delete().eq('project_id', p.id)
    await sb.from('projects').delete().eq('id', p.id)
  }
  const { error } = await sb.from('accounts').delete().eq('id', account)
  console.log('fixture cleanup', error ? 'FAILED: ' + error.message : 'done')
  process.exit(error ? 1 : 0)

}

if (process.argv[2] === 'create') create()
else if (process.argv[2] === 'destroy') destroy()
else { console.log('usage: create|destroy'); process.exit(1) }
