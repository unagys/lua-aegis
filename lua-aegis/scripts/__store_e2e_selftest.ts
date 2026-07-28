// - temp E2E self-test: full store money-path against the real DB with a throwaway account. - \\
// - run: npx tsx --env-file=.env.local scripts/__store_e2e_selftest.ts - \\

import { createHash }               from 'crypto'
import { NextRequest }              from 'next/server'
import { get_supabase }             from '@core/database/supabase'
import { encrypt_secret }           from '@core/crypto/secret_cipher'
import * as plan_enforcement        from '@core/security/plan_enforcement'
import { store_config_upsert,
         store_gateway_upsert,
         store_product_create,
         store_discount_create,
         store_order_create_pending,
         store_order_by_ref }       from '@core/database/dal/store'
import { handle_store_availability,
         handle_store_intent,
         handle_store_discount_check,
         handle_store_redeem,
         handle_store_claim }       from '@/controller/v3/store/v3.store_checkout.controller'
import { handle_store_webhook }     from '@/controller/v3/store/v3.store_webhook.controller'

const __server_key = 'SB-Mid-server-SELFTEST'

let pass = 0
let fail = 0

function check(name: string, cond: boolean): void {

  if (cond) { pass += 1; console.log(`  ok   ${name}`) }
  else      { fail += 1; console.log(`  FAIL ${name}`) }

}

function req(method: string, url: string, body?: unknown): NextRequest {

  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })

}

function midtrans_body(order_ref: string, status_code: string, gross: string, tx: string): string {

  const sig = createHash('sha512').update(`${order_ref}${status_code}${gross}${__server_key}`).digest('hex')
  return JSON.stringify({ order_id: order_ref, status_code, gross_amount: gross, signature_key: sig, transaction_status: tx, transaction_id: 'trx-e2e' })

}

async function webhook(account: string, raw: string) {

  const r = new NextRequest(`http://localhost/api/v3/store/s/${account}/webhook/midtrans`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw,
  })
  const res  = await handle_store_webhook(r, { account_uuid: account, gateway: 'midtrans' })
  return { status: res.status, json: await res.json() }

}

async function main(): Promise<void> {

  console.log('[ - E2E - ] boot (imports loaded)')
  const sb = get_supabase()

  // !!! setup: throwaway account + project + script !!! \\
  // - the storefront is gated on a marketplace-capable plan, so a free seller's shop front stays - \\
  // - closed and every front-door assertion below would fail. seed pro to exercise the real path. - \\
  const { data: acct, error: e1 } = await sb.from('accounts').insert({ username: '__selftest_store__', plan: 'pro', email: null }).select('id').single()
  if (e1 || !acct) { console.log('[ - E2E - ] account insert failed:', e1?.message); process.exit(1) }
  const account = acct.id as string
  console.log('[ - E2E - ] account created')

  try {

    const { data: proj } = await sb.from('projects').insert({ owner_id: account, name: '__selftest_project__' }).select('id').single()
    const project = proj!.id as string
    const { data: scr } = await sb.from('scripts').insert({ project_id: project, name: '__selftest_script__' }).select('id').single()
    const script = scr!.id as string

    await store_config_upsert(account, { enabled: true, require_discord: false })
    await store_gateway_upsert(account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: __server_key })), mode: 'sandbox', enabled: true })
    await store_gateway_upsert(account, 'paypal',   { credentials: encrypt_secret(JSON.stringify({ client_id: 'x', secret: 'y', webhook_id: 'z' })), mode: 'sandbox', enabled: true })
    const product = await store_product_create({ account_id: account, project_id: project, script_id: null, label: '30 Days', duration_days: 30, amount_cents: 15000, currency: 'IDR', active: true, sort_order: 0 })
    await store_discount_create({ account_id: account, code: 'FREEKEY', kind: 'free', amount: 0, bonus_days: 3, max_redemptions: 1, expires_at: null, active: true })
    console.log('[ - E2E - ] setup complete')

    // !!! availability !!! \\
    console.log('[ - E2E - ] availability')
    const av = await handle_store_availability(req('GET', `/api/v3/store/s/${account}/availability`), { account_uuid: account })
    const av_json = await av.json()
    check('200 + enabled',            av.status === 200 && av_json.data.enabled === true)
    check('lists the IDR product',    av_json.data.products?.length === 1 && av_json.data.products[0].amount_cents === 15000)
    check('lists both gateways',      (av_json.data.gateways ?? []).length === 2)
    check('midtrans carries IDR list', (av_json.data.gateways ?? []).some((g: { id: string; currencies: string[] | null }) => g.id === 'midtrans' && g.currencies?.includes('IDR')))

    // !!! discount check !!! \\
    const dc = await handle_store_discount_check(req('POST', `/api/v3/store/s/${account}/discount`, { code: 'freekey' }), { account_uuid: account })
    const dc_json = await dc.json()
    check('discount check finds code', dc.status === 200 && dc_json.data.kind === 'free')

    // !!! currency guard: paypal can't charge IDR !!! \\
    const it = await handle_store_intent(req('POST', `/api/v3/store/s/${account}/intent`, { product_id: product.id, gateway: 'paypal' }), { account_uuid: account })
    const it_json = await it.json()
    check('paypal+IDR -> GATEWAY_CURRENCY 409', it.status === 409 && it_json.code === 'GATEWAY_CURRENCY')

    // !!! webhook mint (simulated paid notification) !!! \\
    console.log('[ - E2E - ] webhook mint')
    const order_ref = 'e2e_' + Date.now().toString(16)
    await store_order_create_pending({
      account_id: account, product_id: product.id, discount_id: null, gateway: 'midtrans',
      script_id: script, project_id: project, duration_days: 30, label: '30 Days',
      order_ref, buyer_discord_id: null, amount_cents: 15000, currency: 'IDR', source: 'checkout',
      is_test: false,
    })

    const bad_sig = await webhook(account, JSON.stringify({ order_id: order_ref, status_code: '200', gross_amount: '15000.00', signature_key: 'ff'.repeat(64), transaction_status: 'settlement' }))
    check('forged signature -> 400',   bad_sig.status === 400)

    const wrong_amount = await webhook(account, midtrans_body(order_ref, '200', '1.00', 'settlement'))
    const after_wrong  = await store_order_by_ref(account, order_ref)
    check('amount mismatch -> no mint', wrong_amount.status === 200 && after_wrong?.status === 'pending')

    const paid = await webhook(account, midtrans_body(order_ref, '200', '15000.00', 'settlement'))
    check('valid paid -> completed + key', paid.status === 200 && paid.json.data?.status === 'completed' && !!paid.json.data?.key)
    const key = paid.json.data?.key as string

    const { data: uk } = await sb.from('unused_keys').select('key').eq('key', key).maybeSingle()
    check('key exists in unused_keys', !!uk)

    const replay = await webhook(account, midtrans_body(order_ref, '200', '15000.00', 'settlement'))
    check('replay -> same key, no double mint', replay.status === 200 && replay.json.data?.key === key)

    // !!! claim page lookup !!! \\
    const order = await store_order_by_ref(account, order_ref)
    const claim = await handle_store_claim(req('GET', `/api/v3/store/claim/${order!.claim_token}`), { claim_token: order!.claim_token! })
    const claim_json = await claim.json()
    check('claim token -> key',        claim.status === 200 && claim_json.data.key === key)

    // !!! refund revokes !!! \\
    console.log('[ - E2E - ] refund')
    const refund = await webhook(account, midtrans_body(order_ref, '200', '15000.00', 'refund'))
    const { data: uk2 } = await sb.from('unused_keys').select('key').eq('key', key).maybeSingle()
    const order2 = await store_order_by_ref(account, order_ref)
    check('refund -> order refunded',  refund.status === 200 && order2?.status === 'refunded')
    check('refund -> key revoked',     !uk2)

    const refund2 = await webhook(account, midtrans_body(order_ref, '200', '15000.00', 'refund'))
    check('refund replay -> no crash', refund2.status === 200)

    // !!! free-code redeem !!! \\
    console.log('[ - E2E - ] free code redeem')
    const rd = await handle_store_redeem(req('POST', `/api/v3/store/s/${account}/redeem`, { product_id: product.id, code: 'FREEKEY' }), { account_uuid: account })
    const rd_json = await rd.json()
    check('redeem -> key + claim_url', rd.status === 200 && !!rd_json.data?.key && !!rd_json.data?.claim_url)
    const rd2 = await handle_store_redeem(req('POST', `/api/v3/store/s/${account}/redeem`, { product_id: product.id, code: 'FREEKEY' }), { account_uuid: account })
    check('redeem cap 1 -> second rejected', rd2.status === 404 || rd2.status === 409)
    if (rd_json.data?.key) {
      await sb.from('unused_keys').delete().eq('key', rd_json.data.key)
      await plan_enforcement.release_keys(account, 1)
    }

  } finally {

    // !!! cleanup (children first, then the account) !!! \\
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
    const { error: del_err } = await sb.from('accounts').delete().eq('id', account)
    console.log(`[ - E2E - ] cleanup ${del_err ? 'FAILED: ' + del_err.message : 'done (account removed)'}`)

  }

  console.log(`[ - E2E - ] done: ${pass} passed, ${fail} failed`)
  // - imported modules keep intervals alive (rate limiter etc.) — exit explicitly. - \\
  process.exit(fail > 0 ? 1 : 0)

}

main().catch(e => { console.log('[ - E2E - ] crashed:', (e as Error).message); process.exit(1) })
