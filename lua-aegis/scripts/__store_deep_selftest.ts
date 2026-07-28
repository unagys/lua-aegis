// - DEEP E2E for the storefront money path — hits the REAL controllers + real DB with throwaway       - \\
// - accounts. covers every gateway webhook (Stripe signed / Xendit token / PayPal stubbed), the        - \\
// - concurrent double-mint race, the free-code redeem race, capacity park→release, bonus_days,          - \\
// - cross-account isolation, the discord-whitelist path, amount/currency tamper, and refund revoke.     - \\
// - run: BOT_API_KEY_SECRET=x npx tsx --env-file=.env.local scripts/__store_deep_selftest.ts             - \\

import { createHash, createHmac }   from 'crypto'
import Stripe                       from 'stripe'
import { NextRequest }              from 'next/server'
import { get_supabase }             from '@core/database/supabase'
import { encrypt_secret }           from '@core/crypto/secret_cipher'
import * as plan_enforcement        from '@core/security/plan_enforcement'
import { plan_active_keys_cap }     from '@/lib/plan_limits'
import { store_config_upsert,
         store_gateway_upsert,
         store_product_create,
         store_discount_create,
         store_order_create_pending,
         store_order_by_ref }       from '@core/database/dal/store'
import { handle_store_intent,
         handle_store_redeem,
         handle_store_claim }       from '@/controller/v3/store/v3.store_checkout.controller'
import { handle_store_webhook }     from '@/controller/v3/store/v3.store_webhook.controller'

const __midtrans_key = 'SB-Mid-server-DEEP'
const __stripe_key   = 'sk_test_deep'
const __stripe_whsec = 'whsec_deep_secret_0123456789'
const __xnd_key      = 'xnd_development_deep'
const __xnd_token    = 'xnd_cbtok_deep'
const __tebex_secret = 'wsec_tebex_deep'

let pass = 0, fail = 0
function check(name: string, cond: boolean): void {
  if (cond) { pass += 1; console.log(`  ok   ${name}`) }
  else      { fail += 1; console.log(`  FAIL ${name}`) }
}

function jreq(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method, headers: { 'Content-Type': 'application/json', ...headers },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
}

// !!! per-gateway signed webhook bodies !!! \\

function midtrans_paid(order_ref: string, gross: string, tx = 'settlement'): string {
  const sig = createHash('sha512').update(`${order_ref}200${gross}${__midtrans_key}`).digest('hex')
  return JSON.stringify({ order_id: order_ref, status_code: '200', gross_amount: gross, signature_key: sig, transaction_status: tx, transaction_id: 'trx' })
}
function stripe_event(order_ref: string, amount_cents: number, ccy: string, type = 'checkout.session.completed', paid = true): { raw: string; sig: string } {
  const raw = JSON.stringify({ id: 'evt', object: 'event', type, data: { object: { id: 'cs_' + order_ref, object: 'checkout.session', payment_status: paid ? 'paid' : 'unpaid', amount_total: amount_cents, currency: ccy.toLowerCase(), metadata: { order_ref } } } })
  const sig = new Stripe(__stripe_key).webhooks.generateTestHeaderString({ payload: raw, secret: __stripe_whsec })
  return { raw, sig }
}
function xendit_paid(order_ref: string, amount_major: number, ccy: string, status = 'PAID'): string {
  return JSON.stringify({ id: 'inv_' + order_ref, external_id: order_ref, status, amount: amount_major, paid_amount: amount_major, currency: ccy })
}
function tebex_event(order_ref: string, amount_major: number, ccy: string, type = 'payment.completed'): { raw: string; sig: string } {
  const raw = JSON.stringify({ id: 'wh_' + order_ref, type, subject: { transaction_id: 'tbx_' + order_ref, custom: order_ref, price: { amount: amount_major.toFixed(2), currency: ccy } } })
  const sig = createHmac('sha256', __tebex_secret).update(createHash('sha256').update(raw).digest('hex')).digest('hex')
  return { raw, sig }
}

async function fire_webhook(account: string, gateway: string, raw: string, headers: Record<string, string> = {}) {
  const r   = new NextRequest(`http://localhost/api/v3/store/s/${account}/webhook/${gateway}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: raw })
  const res = await handle_store_webhook(r, { account_uuid: account, gateway })
  return { status: res.status, json: await res.json() as { success?: boolean; data?: { status?: string; key?: string | null }; message?: string } }
}

interface Ctx { account: string; project: string; script: string }

// - the storefront is gated on a marketplace-capable plan: a free seller's shop front stays closed, - \\
// - which would fail every front-door assertion below. capacity suite derives its fill from this     - \\
// - same plan, so the two can never drift apart again.                                                - \\
const __fixture_plan = 'pro' as const

async function seed(sb: ReturnType<typeof get_supabase>, opts: { username: string }): Promise<Ctx> {
  const { data: acct, error } = await sb.from('accounts').insert({ username: opts.username, plan: __fixture_plan }).select('id').single()
  if (error || !acct) throw new Error('account seed: ' + error?.message)
  const account = acct.id as string
  const { data: proj } = await sb.from('projects').insert({ owner_id: account, name: '__deep_proj__' }).select('id').single()
  const { data: scr }  = await sb.from('scripts').insert({ project_id: proj!.id, name: '__deep_script__' }).select('id').single()
  await store_config_upsert(account, { enabled: true, require_discord: false })
  return { account, project: proj!.id as string, script: scr!.id as string }
}

async function cleanup(sb: ReturnType<typeof get_supabase>, account: string): Promise<void> {
  await sb.from('store_orders').delete().eq('account_id', account)
  await sb.from('store_discounts').delete().eq('account_id', account)
  await sb.from('store_products').delete().eq('account_id', account)
  await sb.from('store_gateways').delete().eq('account_id', account)
  await sb.from('store_config').delete().eq('account_id', account)
  await sb.from('unused_keys').delete().eq('owner_id', account)
  const { data: projs } = await sb.from('projects').select('id').eq('owner_id', account)
  for (const p of projs ?? []) {
    await sb.from('users').delete().eq('project_id', p.id)
    await sb.from('scripts').delete().eq('project_id', p.id)
    await sb.from('projects').delete().eq('id', p.id)
  }
  await sb.from('accounts').delete().eq('id', account)
}

async function make_pending(ctx: Ctx, gateway: string, order_ref: string, amount_cents: number, currency: string, extra: Partial<{ duration_days: number | null; buyer_discord_id: string | null; label: string; is_test: boolean }> = {}): Promise<void> {
  await store_order_create_pending({
    account_id: ctx.account, product_id: null, discount_id: null, gateway: gateway as never,
    script_id: ctx.script, project_id: ctx.project,
    duration_days: extra.duration_days ?? 30, label: extra.label ?? 'Tier',
    order_ref, buyer_discord_id: extra.buyer_discord_id ?? null, amount_cents, currency, source: 'checkout',
    is_test: extra.is_test ?? false,
  })
}

async function main(): Promise<void> {

  console.log('[ - DEEP - ] boot')
  const sb = get_supabase()

  // ============ SUITE 1: every gateway mints via its real signed webhook ============ \\
  {
    console.log('[ - DEEP - ] suite 1: per-gateway webhook mint')
    const ctx = await seed(sb, { username: '__deep_gw__' })
    try {
      await store_gateway_upsert(ctx.account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: __midtrans_key })), mode: 'sandbox', enabled: true })
      await store_gateway_upsert(ctx.account, 'stripe',   { credentials: encrypt_secret(JSON.stringify({ secret_key: __stripe_key, webhook_secret: __stripe_whsec })), mode: 'sandbox', enabled: true })
      await store_gateway_upsert(ctx.account, 'xendit',   { credentials: encrypt_secret(JSON.stringify({ secret_key: __xnd_key, callback_token: __xnd_token })), mode: 'sandbox', enabled: true })
      await store_gateway_upsert(ctx.account, 'tebex',    { credentials: encrypt_secret(JSON.stringify({ project_id: 'p_deep', private_key: 'k_deep', webhook_secret: __tebex_secret })), mode: 'live', enabled: true })

      // - Midtrans (IDR) - \\
      const mref = 'deep_mt_' + Date.now().toString(16)
      await make_pending(ctx, 'midtrans', mref, 15000, 'IDR')
      const m = await fire_webhook(ctx.account, 'midtrans', midtrans_paid(mref, '15000.00'))
      check('midtrans signed → completed + key', m.status === 200 && m.json.data?.status === 'completed' && !!m.json.data?.key)

      // - Stripe (USD, cents) - \\
      const sref = 'deep_st_' + Date.now().toString(16)
      await make_pending(ctx, 'stripe', sref, 550, 'USD')
      const se = stripe_event(sref, 550, 'USD')
      const s  = await fire_webhook(ctx.account, 'stripe', se.raw, { 'stripe-signature': se.sig })
      check('stripe signed → completed + key', s.status === 200 && s.json.data?.status === 'completed' && !!s.json.data?.key)

      // - Xendit (USD major → minor check) - \\
      const xref = 'deep_xn_' + Date.now().toString(16)
      await make_pending(ctx, 'xendit', xref, 550, 'USD')
      const x = await fire_webhook(ctx.account, 'xendit', xendit_paid(xref, 5.5, 'USD'), { 'x-callback-token': __xnd_token })
      check('xendit token → completed + key', x.status === 200 && x.json.data?.status === 'completed' && !!x.json.data?.key)

      // - Tebex (USD major → minor check), X-Signature = HMAC(sha256(body), secret) - \\
      const tref = 'deep_tbx_' + Date.now().toString(16)
      await make_pending(ctx, 'tebex', tref, 550, 'USD')
      const te = tebex_event(tref, 5.5, 'USD')
      const t  = await fire_webhook(ctx.account, 'tebex', te.raw, { 'x-signature': te.sig })
      check('tebex signed → completed + key', t.status === 200 && t.json.data?.status === 'completed' && !!t.json.data?.key)

      // - Tebex declined → order lands in the 'failed' terminal state (owner Sales-log clarity) - \\
      const tdref = 'deep_tbxd_' + Date.now().toString(16)
      await make_pending(ctx, 'tebex', tdref, 550, 'USD')
      const td = tebex_event(tdref, 5.5, 'USD', 'payment.declined')
      await fire_webhook(ctx.account, 'tebex', td.raw, { 'x-signature': td.sig })
      const td_row = await store_order_by_ref(ctx.account, tdref)
      check('tebex declined → order failed', td_row?.status === 'failed')

      // - Tebex validation.webhook → 200 echoing the event id (endpoint handshake) - \\
      const tv    = tebex_event('handshake', 0, 'USD', 'validation.webhook')
      const tvres = await fire_webhook(ctx.account, 'tebex', tv.raw, { 'x-signature': tv.sig })
      check('tebex validation → 200 + echoed id', tvres.status === 200 && (tvres.json as { id?: string }).id === (JSON.parse(tv.raw) as { id: string }).id)

      // - bad signatures rejected per gateway - \\
      const mbad = await fire_webhook(ctx.account, 'midtrans', JSON.stringify({ order_id: mref, status_code: '200', gross_amount: '15000.00', signature_key: 'ff'.repeat(64), transaction_status: 'settlement' }))
      check('midtrans forged sig → 400', mbad.status === 400)
      const sbad = await fire_webhook(ctx.account, 'stripe', se.raw, { 'stripe-signature': 't=1,v1=dead' })
      check('stripe forged sig → 400', sbad.status === 400)
      const xbad = await fire_webhook(ctx.account, 'xendit', xendit_paid(xref, 5.5, 'USD'), { 'x-callback-token': 'wrong' })
      check('xendit wrong token → 400', xbad.status === 400)
      const tbad = await fire_webhook(ctx.account, 'tebex', te.raw, { 'x-signature': 'ff'.repeat(32) })
      check('tebex forged sig → 400', tbad.status === 400)
    } finally { await cleanup(sb, ctx.account) }
  }

  // ============ SUITE 2: PayPal webhook (fetch stubbed: token+verify+capture) ============ \\
  {
    console.log('[ - DEEP - ] suite 2: paypal webhook (stubbed)')
    const ctx = await seed(sb, { username: '__deep_pp__' })
    const real_fetch = globalThis.fetch
    try {
      await store_gateway_upsert(ctx.account, 'paypal', { credentials: encrypt_secret(JSON.stringify({ client_id: 'c', secret: 's', webhook_id: 'wh' })), mode: 'sandbox', enabled: true })
      const pref = 'deep_pp_' + Date.now().toString(16)
      await make_pending(ctx, 'paypal', pref, 550, 'USD')

      // - intercept ONLY paypal API calls; everything else (Supabase = fetch) passes through. - \\
      globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url)
        if (!u.includes('paypal.com')) return real_fetch(url as never, init)
        if (u.includes('/v1/oauth2/token'))          return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 })
        if (u.includes('/verify-webhook-signature')) return new Response(JSON.stringify({ verification_status: 'SUCCESS' }), { status: 200 })
        if (u.includes('/capture'))                  return new Response(JSON.stringify({ status: 'COMPLETED' }), { status: 201 })
        return new Response('{}', { status: 404 })
      }) as typeof fetch

      const approved = JSON.stringify({ event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'ORDER1', purchase_units: [{ custom_id: pref }] } })
      const p = await fire_webhook(ctx.account, 'paypal', approved, { 'paypal-transmission-id': 'x' })
      if (!(p.status === 200 && p.json.data?.status === 'completed' && !!p.json.data?.key)) console.log('    debug paypal:', p.status, JSON.stringify(p.json))
      check('paypal APPROVED+capture COMPLETED → key', p.status === 200 && p.json.data?.status === 'completed' && !!p.json.data?.key)

      // - declined capture must NOT mint a second order - \\
      const pref2 = 'deep_pp2_' + Date.now().toString(16)
      await make_pending(ctx, 'paypal', pref2, 550, 'USD')
      globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url)
        if (!u.includes('paypal.com')) return real_fetch(url as never, init)
        if (u.includes('/v1/oauth2/token'))          return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 })
        if (u.includes('/verify-webhook-signature')) return new Response(JSON.stringify({ verification_status: 'SUCCESS' }), { status: 200 })
        if (u.includes('/capture'))                  return new Response(JSON.stringify({ name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] }), { status: 422 })
        return new Response('{}', { status: 404 })
      }) as typeof fetch
      const pd = await fire_webhook(ctx.account, 'paypal', JSON.stringify({ event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'ORDER2', purchase_units: [{ custom_id: pref2 }] } }), { 'paypal-transmission-id': 'x' })
      const ord2 = await store_order_by_ref(ctx.account, pref2)
      check('paypal declined capture → NOT minted (still pending)', pd.status === 200 && ord2?.status === 'pending')
    } finally { globalThis.fetch = real_fetch; await cleanup(sb, ctx.account) }
  }

  // ============ SUITE 3: concurrent double-mint race (2 identical paid webhooks) ============ \\
  {
    console.log('[ - DEEP - ] suite 3: concurrent double-mint race')
    const ctx = await seed(sb, { username: '__deep_race__' })
    try {
      await store_gateway_upsert(ctx.account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: __midtrans_key })), mode: 'sandbox', enabled: true })
      const rref = 'deep_race_' + Date.now().toString(16)
      await make_pending(ctx, 'midtrans', rref, 15000, 'IDR')

      const [a, b] = await Promise.all([
        fire_webhook(ctx.account, 'midtrans', midtrans_paid(rref, '15000.00')),
        fire_webhook(ctx.account, 'midtrans', midtrans_paid(rref, '15000.00')),
      ])
      const key_a = a.json.data?.key, key_b = b.json.data?.key
      check('both webhooks 200', a.status === 200 && b.status === 200)
      check('both return the SAME key (idempotent)', !!key_a && key_a === key_b)

      const { count } = await sb.from('unused_keys').select('key', { count: 'exact', head: true }).eq('owner_id', ctx.account)
      check('exactly ONE key minted (no double-mint)', count === 1)

      const { data: acct } = await sb.from('accounts').select('active_keys_count').eq('id', ctx.account).single()
      check('active_keys_count net +1 (loser released its slot)', (acct?.active_keys_count ?? -1) === 1)
    } finally { await cleanup(sb, ctx.account) }
  }

  // ============ SUITE 4: free-code concurrent redeem race (max_redemptions=1) ============ \\
  {
    console.log('[ - DEEP - ] suite 4: free-code redeem race')
    const ctx = await seed(sb, { username: '__deep_free__' })
    try {
      const prod = await store_product_create({ account_id: ctx.account, project_id: ctx.project, script_id: null, label: 'Free', duration_days: 7, amount_cents: 0, currency: 'USD', active: true, sort_order: 0 })
      await store_discount_create({ account_id: ctx.account, code: 'ONCE', kind: 'free', amount: 0, bonus_days: 0, max_redemptions: 1, expires_at: null, active: true })

      const [a, b] = await Promise.all([
        handle_store_redeem(jreq('POST', `/x`, { product_id: prod.id, code: 'ONCE' }), { account_uuid: ctx.account }).then(async r => ({ s: r.status, j: await r.json() })),
        handle_store_redeem(jreq('POST', `/x`, { product_id: prod.id, code: 'ONCE' }), { account_uuid: ctx.account }).then(async r => ({ s: r.status, j: await r.json() })),
      ])
      const ok_count = [a, b].filter(r => r.s === 200 && r.j.success).length
      check('exactly ONE free redeem succeeds (cap=1)', ok_count === 1)
      const { count } = await sb.from('unused_keys').select('key', { count: 'exact', head: true }).eq('owner_id', ctx.account)
      check('exactly ONE free key minted', count === 1)
    } finally { await cleanup(sb, ctx.account) }
  }

  // ============ SUITE 5: capacity park → release → mint ============ \\
  {
    console.log('[ - DEEP - ] suite 5: capacity park → release')
    const ctx = await seed(sb, { username: '__deep_cap__' })
    try {
      await store_gateway_upsert(ctx.account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: __midtrans_key })), mode: 'sandbox', enabled: true })
      // - fill the seeded plan's active-key cap so the mint parks. reading the cap from plan_limits - \\
      // - keeps this correct when the fixture plan or the plan table changes.                        - \\
      await sb.from('accounts').update({ active_keys_count: plan_active_keys_cap(__fixture_plan) }).eq('id', ctx.account)
      const cref = 'deep_cap_' + Date.now().toString(16)
      await make_pending(ctx, 'midtrans', cref, 15000, 'IDR')

      const parked = await fire_webhook(ctx.account, 'midtrans', midtrans_paid(cref, '15000.00'))
      const o1 = await store_order_by_ref(ctx.account, cref)
      check('cap full → order parked pending_capacity, no key', o1?.status === 'pending_capacity' && !o1?.minted_key)

      // - free the cap, re-fire the same webhook → mints now. - \\
      await sb.from('accounts').update({ active_keys_count: 0 }).eq('id', ctx.account)
      const retry = await fire_webhook(ctx.account, 'midtrans', midtrans_paid(cref, '15000.00'))
      check('after cap freed → mints', retry.status === 200 && retry.json.data?.status === 'completed' && !!retry.json.data?.key)
      void parked
    } finally { await cleanup(sb, ctx.account) }
  }

  // ============ SUITE 6: intent (discount enforce, currency guard, zero-total mint, bonus_days) ============ \\
  {
    console.log('[ - DEEP - ] suite 6: intent + discounts')
    const ctx = await seed(sb, { username: '__deep_int__' })
    try {
      await store_gateway_upsert(ctx.account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: __midtrans_key })), mode: 'sandbox', enabled: true })
      const prod   = await store_product_create({ account_id: ctx.account, project_id: ctx.project, script_id: null, label: '30d', duration_days: 30, amount_cents: 15000, currency: 'IDR', active: true, sort_order: 0 })
      const usdprod = await store_product_create({ account_id: ctx.account, project_id: ctx.project, script_id: null, label: 'usd', duration_days: 30, amount_cents: 500, currency: 'USD', active: true, sort_order: 1 })
      await store_discount_create({ account_id: ctx.account, code: 'FULL', kind: 'percent', amount: 100, bonus_days: 5, max_redemptions: null, expires_at: null, active: true })
      await store_discount_create({ account_id: ctx.account, code: 'HALF', kind: 'percent', amount: 50, bonus_days: 0, max_redemptions: null, expires_at: null, active: true })

      // - Midtrans is IDR-only → a USD product must be rejected BEFORE any gateway call (currency guard). - \\
      const badccy = await handle_store_intent(jreq('POST', '/x', { product_id: usdprod.id, gateway: 'midtrans' }), { account_uuid: ctx.account })
      const badccy_j = await badccy.json() as { code?: string }
      check('midtrans+USD intent → GATEWAY_CURRENCY 409', badccy.status === 409 && badccy_j.code === 'GATEWAY_CURRENCY')

      // - 100%-off code → mints immediately (no gateway hop) + bonus_days extends expiry - \\
      const full = await handle_store_intent(jreq('POST', '/x', { product_id: prod.id, gateway: 'midtrans', code: 'FULL' }), { account_uuid: ctx.account })
      const full_j = await full.json() as { success?: boolean; data?: { minted?: boolean; redirect_url?: string } }
      check('100%-off → minted immediately (no gateway)', full.status === 200 && full_j.data?.minted === true)
      // - verify the minted key carries 30 + 5 bonus days (± a small window) - \\
      const { data: keyrow } = await sb.from('unused_keys').select('key_expire').eq('owner_id', ctx.account).limit(1).single()
      const want_expire = Math.floor(Date.now() / 1000) + 35 * 86400
      check('bonus_days applied (35d expiry)', !!keyrow?.key_expire && Math.abs((keyrow.key_expire as number) - want_expire) < 3600)

      // - 50%-off: the gateway create hits the real Midtrans API with a fake key → 502 (expected in test), - \\
      // - but the SECURITY-relevant part is that the pending order was persisted at the DISCOUNTED amount   - \\
      // - server-side (7500 IDR) BEFORE the gateway call — the client can never tamper the charge.          - \\
      const half = await handle_store_intent(jreq('POST', '/x', { product_id: prod.id, gateway: 'midtrans', code: 'HALF' }), { account_uuid: ctx.account })
      check('50%-off → no immediate mint (real gateway hop, 502 w/ fake creds)', half.status !== 200 || (await half.clone().json() as { data?: { minted?: boolean } }).data?.minted !== true)
      const { data: halford } = await sb.from('store_orders').select('amount_cents, discount_id').eq('account_id', ctx.account).not('discount_id', 'is', null).order('created_at', { ascending: false }).limit(1).maybeSingle()
      check('discount enforced server-side: order persisted at 7500 IDR', halford?.amount_cents === 7500)
    } finally { await cleanup(sb, ctx.account) }
  }

  // ============ SUITE 7: cross-account isolation + amount tamper ============ \\
  {
    console.log('[ - DEEP - ] suite 7: cross-account isolation + tamper')
    const a = await seed(sb, { username: '__deep_isoA__' })
    const b = await seed(sb, { username: '__deep_isoB__' })
    try {
      await store_gateway_upsert(a.account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: __midtrans_key })), mode: 'sandbox', enabled: true })
      await store_gateway_upsert(b.account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: __midtrans_key })), mode: 'sandbox', enabled: true })

      const aref = 'deep_iso_' + Date.now().toString(16)
      await make_pending(a, 'midtrans', aref, 15000, 'IDR')

      // - fire A's order_ref at account B's webhook → B has no such order → no mint - \\
      const wrong = await fire_webhook(b.account, 'midtrans', midtrans_paid(aref, '15000.00'))
      const { count: bkeys } = await sb.from('unused_keys').select('key', { count: 'exact', head: true }).eq('owner_id', b.account)
      check('cross-account webhook → no key minted for B', wrong.status === 200 && (bkeys ?? 0) === 0)
      const aord = await store_order_by_ref(a.account, aref)
      check('A order untouched (still pending)', aord?.status === 'pending')

      // - amount tamper: pay 1 IDR for a 15000 order → no mint - \\
      const tamper = await fire_webhook(a.account, 'midtrans', midtrans_paid(aref, '1.00'))
      const aord2 = await store_order_by_ref(a.account, aref)
      check('amount tamper (1 vs 15000) → no mint', tamper.status === 200 && aord2?.status === 'pending')

      // - correct amount now mints - \\
      const good = await fire_webhook(a.account, 'midtrans', midtrans_paid(aref, '15000.00'))
      check('correct amount → mints', good.status === 200 && !!good.json.data?.key)
    } finally { await cleanup(sb, a.account); await cleanup(sb, b.account) }
  }

  // ============ SUITE 8: discord-required → key whitelisted to users table + refund revoke ============ \\
  {
    console.log('[ - DEEP - ] suite 8: discord path + refund revoke')
    const ctx = await seed(sb, { username: '__deep_dc__' })
    try {
      await store_config_upsert(ctx.account, { enabled: true, require_discord: true })
      await store_gateway_upsert(ctx.account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: __midtrans_key })), mode: 'sandbox', enabled: true })
      const dref = 'deep_dc_' + Date.now().toString(16)
      await make_pending(ctx, 'midtrans', dref, 15000, 'IDR', { buyer_discord_id: '123456789012345678' })

      const paid = await fire_webhook(ctx.account, 'midtrans', midtrans_paid(dref, '15000.00'))
      const key  = paid.json.data?.key as string
      check('discord order → completed + key', paid.status === 200 && !!key)
      const { data: urow } = await sb.from('users').select('user_key, discord_id').eq('user_key', key).maybeSingle()
      check('key whitelisted to users table (not unused_keys)', !!urow && urow.discord_id === '123456789012345678')
      const { data: ukrow } = await sb.from('unused_keys').select('key').eq('key', key).maybeSingle()
      check('key NOT in unused_keys (discord path)', !ukrow)

      // - refund revokes the users-table key - \\
      const refund = await fire_webhook(ctx.account, 'midtrans', midtrans_paid(dref, '15000.00', 'refund'))
      const { data: urow2 } = await sb.from('users').select('user_key').eq('user_key', key).maybeSingle()
      const ord = await store_order_by_ref(ctx.account, dref)
      check('refund → order refunded + users-table key revoked', refund.status === 200 && ord?.status === 'refunded' && !urow2)
    } finally { await cleanup(sb, ctx.account) }
  }

  // ============ SUITE 9: failed/expired/cancelled webhook → order marked 'failed' (UX log) ============ \\
  {
    console.log('[ - DEEP - ] suite 9: failed/expired → order marked failed')
    const ctx = await seed(sb, { username: '__deep_fail__' })
    try {
      await store_gateway_upsert(ctx.account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: __midtrans_key })), mode: 'sandbox', enabled: true })

      // - a pending order that the buyer lets expire → Midtrans sends transaction_status 'expire'. - \\
      const fref = 'deep_fail_' + Date.now().toString(16)
      await make_pending(ctx, 'midtrans', fref, 15000, 'IDR')
      const exp = await fire_webhook(ctx.account, 'midtrans', midtrans_paid(fref, '15000.00', 'expire'))
      const o1  = await store_order_by_ref(ctx.account, fref)
      check('expire webhook → order marked failed (not stuck pending)', exp.status === 200 && o1?.status === 'failed')
      const { count: keys } = await sb.from('unused_keys').select('key', { count: 'exact', head: true }).eq('owner_id', ctx.account)
      check('failed order → no key minted', (keys ?? 0) === 0)

      // - a COMPLETED order must NEVER be downgraded to failed by a late/duplicate deny event. - \\
      const gref = 'deep_ok_' + Date.now().toString(16)
      await make_pending(ctx, 'midtrans', gref, 15000, 'IDR')
      await fire_webhook(ctx.account, 'midtrans', midtrans_paid(gref, '15000.00'))          // - pay it - \\
      const late = await fire_webhook(ctx.account, 'midtrans', midtrans_paid(gref, '15000.00', 'deny'))
      const o2   = await store_order_by_ref(ctx.account, gref)
      check('late deny on a paid order → stays completed', late.status === 200 && o2?.status === 'completed')
    } finally { await cleanup(sb, ctx.account) }
  }

  console.log(`[ - DEEP - ] done: ${pass} passed, ${fail} failed`)
  process.exit(fail > 0 ? 1 : 0)

}

main().catch(e => {
  const msg = e instanceof Error ? (e.stack ?? e.message) : JSON.stringify(e)
  console.log('[ - DEEP - ] crashed:', msg)
  process.exit(1)
})
