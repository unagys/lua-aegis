import type { payment_gateway }    from '@/lib/gateways/_types'
import type { store_gateway_id }   from '@/models/db'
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

export type { payment_gateway, checkout_input, checkout_result, webhook_result, gateway_field } from '@/lib/gateways/_types'
