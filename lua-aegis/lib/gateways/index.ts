import type { payment_gateway }    from '@/lib/gateways/_types'
import type { gateway_creds }      from '@/lib/gateways/_types'
import type { store_gateway_id,
              store_gateway_mode } from '@/models/db'
import { paypal_gateway }          from '@/lib/gateways/paypal'
import { stripe_gateway }          from '@/lib/gateways/stripe'
import { midtrans_gateway }        from '@/lib/gateways/midtrans'
import { xendit_gateway }          from '@/lib/gateways/xendit'
import { tebex_gateway }           from '@/lib/gateways/tebex'

// - gateway registry. add a new provider = add a module + one entry here. - \\

export const GATEWAY_IDS: store_gateway_id[] = ['paypal', 'stripe', 'midtrans', 'xendit', 'tebex']

const __registry: Record<store_gateway_id, payment_gateway> = {
  paypal  : paypal_gateway,
  stripe  : stripe_gateway,
  midtrans: midtrans_gateway,
  xendit  : xendit_gateway,
  tebex   : tebex_gateway,
}

/**
 * @description resolve a gateway module by id. null for an unknown id.
 * @param {string} id
 * @returns {payment_gateway | null}
 */
export function get_gateway(id: string): payment_gateway | null {

  return (__registry as Record<string, payment_gateway>)[id] ?? null

}

/**
 * @description true when id is a known gateway.
 * @param {string} id
 * @returns {boolean}
 */
export function is_gateway_id(id: string): id is store_gateway_id {

  return (GATEWAY_IDS as string[]).includes(id)

}

/**
 * @description the environment a connection ACTUALLY runs in. the owner's stored mode flag is a label;
 *   for key-prefixed gateways (Stripe / Xendit / Midtrans) the credentials themselves decide, so a test
 *   key stored under "live" still reads as sandbox and its orders are tagged as test.
 * @param {string} id - gateway id
 * @param {gateway_creds | null} creds - decrypted credentials, null when unreadable / not connected
 * @param {store_gateway_mode} stored - the mode saved on the gateway row
 * @returns {store_gateway_mode}
 */
export function effective_gateway_mode(id: string, creds: gateway_creds | null, stored: store_gateway_mode): store_gateway_mode {

  const gw = get_gateway(id)
  if (!gw || !gw.detect_mode || !creds) return stored
  return gw.detect_mode(creds) ?? stored

}

export type { payment_gateway, checkout_input, checkout_result, webhook_result, gateway_field } from '@/lib/gateways/_types'
