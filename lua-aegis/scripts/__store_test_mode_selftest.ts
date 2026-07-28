// - self-test for storefront TEST MODE. covers the two decisions that make a rehearsal safe: does the  - \\
// - request hold a valid preview token, and which environment do these credentials actually belong to. - \\
// - pure logic — no database, no network.                                                               - \\
// - run: npx tsx --env-file=.env.local scripts/__store_test_mode_selftest.ts                             - \\

import { NextRequest }               from 'next/server'
import { is_preview_request,
         key_note_for }              from '@/controller/v3/store/_store_common'
import { effective_gateway_mode }    from '@/lib/gateways'
import type { store_config }         from '@/controller/v3/store/_store_common'

let pass = 0
let fail = 0

function check(name: string, cond: boolean): void {

  if (cond) { pass += 1; console.log(`  ok   ${name}`) }
  else      { fail += 1; console.log(`  FAIL ${name}`) }

}

function cfg(preview_token: string | null, enabled = false): store_config {

  return { enabled, require_discord: false, tos_text: null, privacy_text: null, brand_name: null, brand_product: null, brand_logo_url: null, brand_banner_url: null, preview_token }

}

function req(url: string, headers: Record<string, string> = {}): NextRequest {

  return new NextRequest(`http://localhost${url}`, { method: 'GET', headers })

}

async function main(): Promise<void> {

  const token = 'a'.repeat(64)

  console.log('[ - TEST MODE - ] preview token')
  check('valid token in query -> preview',   is_preview_request(req(`/x?preview=${token}`), cfg(token)) === true)
  check('valid token in header -> preview',  is_preview_request(req('/x', { 'x-store-preview': token }), cfg(token)) === true)
  check('wrong token -> not preview',        is_preview_request(req(`/x?preview=${'b'.repeat(64)}`), cfg(token)) === false)
  check('short token -> not preview',        is_preview_request(req('/x?preview=a'), cfg(token)) === false)
  check('no token sent -> not preview',      is_preview_request(req('/x'), cfg(token)) === false)
  check('store has no token -> not preview', is_preview_request(req(`/x?preview=${token}`), cfg(null)) === false)
  check('null config -> not preview',        is_preview_request(req(`/x?preview=${token}`), null) === false)

  console.log('[ - TEST MODE - ] gateway environment from credentials')
  check('stripe sk_test_ -> sandbox',        effective_gateway_mode('stripe', { secret_key: 'sk_test_abc' }, 'live') === 'sandbox')
  check('stripe rk_test_ -> sandbox',        effective_gateway_mode('stripe', { secret_key: 'rk_test_abc' }, 'live') === 'sandbox')
  check('stripe sk_live_ -> live',           effective_gateway_mode('stripe', { secret_key: 'sk_live_abc' }, 'sandbox') === 'live')
  check('stripe unknown prefix -> stored',   effective_gateway_mode('stripe', { secret_key: 'whatever' }, 'sandbox') === 'sandbox')
  check('xendit development -> sandbox',     effective_gateway_mode('xendit', { secret_key: 'xnd_development_abc' }, 'live') === 'sandbox')
  check('xendit production -> live',         effective_gateway_mode('xendit', { secret_key: 'xnd_production_abc' }, 'sandbox') === 'live')
  check('midtrans SB- server key -> sandbox', effective_gateway_mode('midtrans', { server_key: 'SB-Mid-server-abc' }, 'live') === 'sandbox')
  check('midtrans Mid-server -> live',       effective_gateway_mode('midtrans', { server_key: 'Mid-server-abc' }, 'sandbox') === 'live')
  check('paypal has no detection -> stored', effective_gateway_mode('paypal', { client_id: 'x', secret: 'y' }, 'sandbox') === 'sandbox')
  check('tebex has no detection -> stored',  effective_gateway_mode('tebex', { project_id: 'x' }, 'live') === 'live')
  check('unreadable creds -> stored',        effective_gateway_mode('stripe', null, 'live') === 'live')
  check('unknown gateway -> stored',         effective_gateway_mode('nope', { secret_key: 'sk_test_abc' }, 'live') === 'live')

  console.log('[ - TEST MODE - ] minted key note')
  check('test order note is tagged',         key_note_for('30 Days', true) === '30 Days [test]')
  check('real order note is untouched',      key_note_for('30 Days', false) === '30 Days')
  check('missing label stays empty',         key_note_for(null, false) === '')

  console.log(`\n[ - TEST MODE - ] ${pass} passed, ${fail} failed`)
  process.exit(fail === 0 ? 0 : 1)

}

main().catch(e => { console.log('[ - TEST MODE - ] crashed:', (e as Error).message); process.exit(1) })
