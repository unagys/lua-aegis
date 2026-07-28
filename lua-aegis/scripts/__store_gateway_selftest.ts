// - temp self-test harness for the store gateway modules. run: npx tsx scripts/__store_gateway_selftest.ts - \\

import { createHash, createHmac } from 'crypto'
import Stripe               from 'stripe'
import { midtrans_gateway } from '@/lib/gateways/midtrans'
import { xendit_gateway }   from '@/lib/gateways/xendit'
import { stripe_gateway }   from '@/lib/gateways/stripe'
import { paypal_gateway }   from '@/lib/gateways/paypal'
import { tebex_gateway }    from '@/lib/gateways/tebex'
import { major_amount, major_amount_string, minor_amount } from '@/lib/gateways/_types'

let pass = 0
let fail = 0

function check(name: string, cond: boolean): void {

  if (cond) { pass += 1; console.log(`  ok   ${name}`) }
  else      { fail += 1; console.log(`  FAIL ${name}`) }

}

async function main(): Promise<void> {

  console.log('[ - SELFTEST - ] amounts')
  check('USD 550 -> 5.5 major',        major_amount(550, 'USD') === 5.5)
  check('IDR 15000 -> 15000 major',    major_amount(15000, 'IDR') === 15000)
  check('USD 550 -> "5.50" string',    major_amount_string(550, 'USD') === '5.50')
  check('IDR "15000.00" -> 15000 minor', minor_amount('15000.00', 'IDR') === 15000)
  check('USD 5.5 -> 550 minor',        minor_amount(5.5, 'USD') === 550)
  check('garbage -> null minor',       minor_amount('abc', 'USD') === null)

  console.log('[ - SELFTEST - ] midtrans webhook')
  const server_key = 'SB-Mid-server-TESTKEY'
  const mk_body = (order_id: string, status_code: string, gross: string, tx: string) => {
    const sig = createHash('sha512').update(`${order_id}${status_code}${gross}${server_key}`).digest('hex')
    return JSON.stringify({ order_id, status_code, gross_amount: gross, signature_key: sig, transaction_status: tx, transaction_id: 'trx-1' })
  }
  const mt_ok = await midtrans_gateway.verify_webhook({ server_key }, 'sandbox', mk_body('ref1', '200', '15000.00', 'settlement'), new Headers())
  check('valid settlement -> paid',    mt_ok.ok && mt_ok.result?.status === 'paid' && mt_ok.result.order_ref === 'ref1' && mt_ok.result.amount_cents === 15000)
  const mt_bad = await midtrans_gateway.verify_webhook({ server_key: 'other-key' }, 'sandbox', mk_body('ref1', '200', '15000.00', 'settlement'), new Headers())
  check('wrong server key -> reject',  mt_bad.ok === false)
  const mt_ref = await midtrans_gateway.verify_webhook({ server_key }, 'sandbox', mk_body('ref1', '200', '15000.00', 'refund'), new Headers())
  check('refund -> refunded',          mt_ref.ok && mt_ref.result?.status === 'refunded')
  const mt_pend = await midtrans_gateway.verify_webhook({ server_key }, 'sandbox', mk_body('ref1', '201', '15000.00', 'pending'), new Headers())
  check('pending -> other',            mt_pend.ok && mt_pend.result?.status === 'other')

  console.log('[ - SELFTEST - ] xendit webhook')
  const creds_x = { secret_key: 'xnd_dev_x', callback_token: 'cbtok_123' }
  const x_hdr = (t: string) => new Headers({ 'x-callback-token': t })
  const x_body = JSON.stringify({ id: 'inv_1', external_id: 'ref2', status: 'PAID', amount: 5.5, paid_amount: 5.5, currency: 'USD' })
  const xd_ok  = await xendit_gateway.verify_webhook(creds_x, 'live', x_body, x_hdr('cbtok_123'))
  check('valid token PAID -> paid',    xd_ok.ok && xd_ok.result?.status === 'paid' && xd_ok.result.amount_cents === 550 && xd_ok.result.order_ref === 'ref2')
  const xd_bad = await xendit_gateway.verify_webhook(creds_x, 'live', x_body, x_hdr('wrong'))
  check('wrong token -> reject',       xd_bad.ok === false)
  const xd_none = await xendit_gateway.verify_webhook(creds_x, 'live', x_body, new Headers())
  check('missing token -> reject',     xd_none.ok === false)

  console.log('[ - SELFTEST - ] stripe webhook')
  const whsec  = 'whsec_test_secret_1234567890'
  const sess   = { id: 'cs_1', object: 'checkout.session', payment_status: 'paid', amount_total: 550, currency: 'usd', metadata: { order_ref: 'ref3' }, client_reference_id: 'ref3' }
  const mk_evt = (type: string, obj: Record<string, unknown>) => JSON.stringify({ id: 'evt_1', object: 'event', type, data: { object: obj } })
  const sign   = (payload: string) => new Stripe('sk_test_x').webhooks.generateTestHeaderString({ payload, secret: whsec })
  const p1     = mk_evt('checkout.session.completed', sess)
  const st_ok  = await stripe_gateway.verify_webhook({ secret_key: 'sk_test_x', webhook_secret: whsec }, 'live', p1, new Headers({ 'stripe-signature': sign(p1) }))
  check('signed completed(paid) -> paid', st_ok.ok && st_ok.result?.status === 'paid' && st_ok.result.order_ref === 'ref3' && st_ok.result.amount_cents === 550)
  const p2     = mk_evt('checkout.session.completed', { ...sess, payment_status: 'unpaid' })
  const st_un  = await stripe_gateway.verify_webhook({ secret_key: 'sk_test_x', webhook_secret: whsec }, 'live', p2, new Headers({ 'stripe-signature': sign(p2) }))
  check('completed(unpaid) -> other',  st_un.ok && st_un.result?.status === 'other')
  const p3     = mk_evt('checkout.session.async_payment_succeeded', { ...sess, payment_status: 'unpaid' })
  const st_as  = await stripe_gateway.verify_webhook({ secret_key: 'sk_test_x', webhook_secret: whsec }, 'live', p3, new Headers({ 'stripe-signature': sign(p3) }))
  check('async_payment_succeeded -> paid', st_as.ok && st_as.result?.status === 'paid')
  const st_bad = await stripe_gateway.verify_webhook({ secret_key: 'sk_test_x', webhook_secret: whsec }, 'live', p1, new Headers({ 'stripe-signature': 't=1,v1=deadbeef' }))
  check('bad signature -> reject',     st_bad.ok === false)

  console.log('[ - SELFTEST - ] paypal webhook (fetch stubbed)')
  const real_fetch = globalThis.fetch
  const paypal_creds = { client_id: 'cid', secret: 'sec', webhook_id: 'wh1' }
  const approved_evt = JSON.stringify({
    event_type: 'CHECKOUT.ORDER.APPROVED',
    resource   : { id: 'ORDER1', purchase_units: [{ custom_id: 'ref4' }] },
  })
  const stub = (capture_status: number, capture_body: Record<string, unknown>) => {
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      const u = String(url)
      if (u.includes('/v1/oauth2/token'))                    return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 })
      if (u.includes('/verify-webhook-signature'))           return new Response(JSON.stringify({ verification_status: 'SUCCESS' }), { status: 200 })
      if (u.includes('/capture'))                            return new Response(JSON.stringify(capture_body), { status: capture_status })
      return new Response('{}', { status: 404 })
    }) as typeof fetch
  }

  stub(201, { status: 'COMPLETED' })
  const pp_ok = await paypal_gateway.verify_webhook(paypal_creds, 'sandbox', approved_evt, new Headers({ 'paypal-transmission-id': 'x' }))
  check('capture COMPLETED -> paid',   pp_ok.ok && pp_ok.result?.status === 'paid' && pp_ok.result.order_ref === 'ref4')

  stub(422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] })
  const pp_dec = await paypal_gateway.verify_webhook(paypal_creds, 'sandbox', approved_evt, new Headers())
  check('INSTRUMENT_DECLINED -> NOT paid', pp_dec.ok && pp_dec.result === undefined)

  stub(422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'ORDER_ALREADY_CAPTURED' }] })
  const pp_alr = await paypal_gateway.verify_webhook(paypal_creds, 'sandbox', approved_evt, new Headers())
  check('ORDER_ALREADY_CAPTURED -> paid', pp_alr.ok && pp_alr.result?.status === 'paid')

  const cap_evt = JSON.stringify({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP1', custom_id: 'ref4' } })
  stub(500, {})
  const pp_cap = await paypal_gateway.verify_webhook(paypal_creds, 'sandbox', cap_evt, new Headers())
  check('CAPTURE.COMPLETED -> paid',   pp_cap.ok && pp_cap.result?.status === 'paid' && pp_cap.result.order_ref === 'ref4')

  globalThis.fetch = (async () => new Response(JSON.stringify({ verification_status: 'FAILURE' }), { status: 200 })) as typeof fetch
  const pp_bad = await paypal_gateway.verify_webhook(paypal_creds, 'sandbox', approved_evt, new Headers())
  check('verify FAILURE -> reject',    pp_bad.ok === false)

  globalThis.fetch = real_fetch

  console.log('[ - SELFTEST - ] tebex webhook (X-Signature)')
  const tbx_secret = 'wsec_tebex_test'
  const tbx_sign   = (raw: string) => createHmac('sha256', tbx_secret).update(createHash('sha256').update(raw).digest('hex')).digest('hex')
  const tbx_hdr    = (raw: string) => new Headers({ 'x-signature': tbx_sign(raw) })
  const tbx_paid   = JSON.stringify({ id: 'wh_1', type: 'payment.completed', subject: { transaction_id: 'tbx-tx-1', custom: 'ref5', price: { amount: '5.50', currency: 'USD' } } })
  const tb_ok      = await tebex_gateway.verify_webhook({ webhook_secret: tbx_secret }, 'live', tbx_paid, tbx_hdr(tbx_paid))
  check('valid completed -> paid',      tb_ok.ok && tb_ok.result?.status === 'paid' && tb_ok.result.order_ref === 'ref5' && tb_ok.result.amount_cents === 550 && tb_ok.result.external_ref === 'tbx-tx-1')
  const tb_bad     = await tebex_gateway.verify_webhook({ webhook_secret: 'other' }, 'live', tbx_paid, tbx_hdr(tbx_paid))
  check('wrong secret -> reject',       tb_bad.ok === false)
  const tb_nosig   = await tebex_gateway.verify_webhook({ webhook_secret: tbx_secret }, 'live', tbx_paid, new Headers())
  check('missing signature -> reject',  tb_nosig.ok === false)
  const tbx_val    = JSON.stringify({ id: 'wh_val_1', type: 'validation.webhook' })
  const tb_val     = await tebex_gateway.verify_webhook({ webhook_secret: tbx_secret }, 'live', tbx_val, tbx_hdr(tbx_val))
  check('validation.webhook -> ack id', tb_val.ok && (tb_val.result?.ack as { id?: string })?.id === 'wh_val_1' && tb_val.result?.status === 'other')
  const tbx_ref    = JSON.stringify({ id: 'wh_2', type: 'payment.refunded', subject: { transaction_id: 'tbx-tx-1', custom: 'ref5', price: { amount: '5.50', currency: 'USD' } } })
  const tb_ref     = await tebex_gateway.verify_webhook({ webhook_secret: tbx_secret }, 'live', tbx_ref, tbx_hdr(tbx_ref))
  check('refunded -> refunded',         tb_ref.ok && tb_ref.result?.status === 'refunded')
  const tbx_dec    = JSON.stringify({ id: 'wh_3', type: 'payment.declined', subject: { custom: 'ref5' } })
  const tb_dec     = await tebex_gateway.verify_webhook({ webhook_secret: tbx_secret }, 'live', tbx_dec, tbx_hdr(tbx_dec))
  check('declined -> failed',           tb_dec.ok && tb_dec.result?.status === 'failed')

  // - tebex checkout: our order_ref rides in basket.custom; links.checkout becomes the redirect. - \\
  let tbx_sent: Record<string, unknown> = {}
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).includes('/api/checkout')) {
      tbx_sent = JSON.parse(String(init?.body ?? '{}'))
      return new Response(JSON.stringify({ ident: 'bskt_1', links: { checkout: 'https://pay.tebex.io/bskt_1' } }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  const tb_co = await tebex_gateway.create_checkout({ project_id: 'p1', private_key: 'k1', webhook_secret: tbx_secret }, 'live', {
    order_ref: 'ref5', amount_cents: 550, currency: 'USD', label: 'Sword',
    return_url: 'https://x/return', cancel_url: 'https://x/cancel', webhook_url: 'https://api.luaegis.net/api/v3/store/s/acc1/webhook/tebex', buyer_email: 'buyer@example.com',
  })
  const tbx_basket = tbx_sent.basket as Record<string, unknown> | undefined
  const tbx_item   = (tbx_sent.items as { package?: { price?: number } }[] | undefined)?.[0]
  check('tebex checkout -> redirect + ident', tb_co.redirect_url === 'https://pay.tebex.io/bskt_1' && tb_co.external_ref === 'bskt_1')
  check('tebex basket -> custom + major price', (tbx_basket?.custom as { order_ref?: string })?.order_ref === 'ref5' && tbx_item?.package?.price === 5.5)
  globalThis.fetch = real_fetch

  console.log('[ - SELFTEST - ] webhook auto-registration (fetch stubbed)')
  const wh_url = 'https://api.luaegis.net/api/v3/store/s/acc1/webhook/paypal'

  // - paypal: no existing webhook -> creates one and returns its id. - \\
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url)
    if (u.includes('/v1/oauth2/token'))          return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 })
    if (u.includes('/v1/notifications/webhooks') && (!init || !init.method || init.method === 'GET'))
      return new Response(JSON.stringify({ webhooks: [] }), { status: 200 })
    if (u.includes('/v1/notifications/webhooks') && init?.method === 'POST')
      return new Response(JSON.stringify({ id: 'WH-NEW' }), { status: 201 })
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  const pp_reg = await paypal_gateway.register_webhook!({ client_id: 'c', secret: 's' }, 'sandbox', wh_url)
  check('paypal register -> creates + returns id', pp_reg.ok && pp_reg.creds_patch?.webhook_id === 'WH-NEW')

  // - paypal: webhook already exists for our url -> reuses its id, no create. - \\
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url)
    if (u.includes('/v1/oauth2/token'))          return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 })
    if (u.includes('/v1/notifications/webhooks') && (!init || !init.method || init.method === 'GET'))
      return new Response(JSON.stringify({ webhooks: [{ id: 'WH-OLD', url: wh_url }] }), { status: 200 })
    return new Response('{}', { status: 500 })
  }) as typeof fetch
  const pp_reuse = await paypal_gateway.register_webhook!({ client_id: 'c', secret: 's' }, 'sandbox', wh_url)
  check('paypal register -> reuses existing id', pp_reuse.ok && pp_reuse.creds_patch?.webhook_id === 'WH-OLD')

  // - xendit: callback url registration. - \\
  globalThis.fetch = (async (url: RequestInfo | URL) =>
    String(url).includes('/callback_urls/invoice') ? new Response('{}', { status: 200 }) : new Response('{}', { status: 404 })
  ) as typeof fetch
  const xd_reg = await xendit_gateway.register_webhook!({ secret_key: 'k', callback_token: 't' }, 'live', wh_url)
  check('xendit register -> callback url set', xd_reg.ok === true)

  // - midtrans: checkout carries X-Override-Notification so no dashboard setup is needed. - \\
  let seen_override = ''
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).includes('/snap/v1/transactions')) {
      seen_override = new Headers(init?.headers).get('x-override-notification') ?? ''
      return new Response(JSON.stringify({ redirect_url: 'https://app.sandbox.midtrans.com/snap/x', token: 'tk' }), { status: 201 })
    }
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  await midtrans_gateway.create_checkout({ server_key }, 'sandbox', {
    order_ref: 'ref9', amount_cents: 15000, currency: 'IDR', label: 'x',
    return_url: 'https://x/return', cancel_url: 'https://x/cancel', webhook_url: wh_url,
  })
  check('midtrans checkout -> X-Override-Notification header', seen_override === wh_url)

  globalThis.fetch = real_fetch

  console.log(`[ - SELFTEST - ] done: ${pass} passed, ${fail} failed`)
  if (fail > 0) process.exit(1)

}

main().catch(e => { console.log('[ - SELFTEST - ] crashed:', (e as Error).message); process.exit(1) })
