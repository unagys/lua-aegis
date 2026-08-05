import * as env                  from '@/lib/env'
import * as hash                 from '@core/crypto/hash'
import { ip_prefix }             from '@core/integrations/rewards/ip_prefix'

type unknown_record = Record<string, unknown>

function __record(value: unknown): unknown_record | null {

  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as unknown_record
    : null

}

function __string_at(value: unknown, path: string[]): string | null {

  let current: unknown = value
  for (const key of path) {
    const record = __record(current)
    if (!record) return null
    current = record[key]
  }
  if (typeof current !== 'string') return null
  const normalized = current.trim().toLowerCase()
  return normalized || null

}

/**
 * @description hash a stable payment identity with the server secret and a domain separator.
 * @param {string} identity
 * @returns {Promise<string>}
 */
export async function referral_identity_hash(identity: string): Promise<string> {

  return hash.hmac_sign(`affiliate-identity-v1:${identity.trim().toLowerCase()}`, env.session_secret())

}

/**
 * @description pseudonymize a trusted client IP prefix without retaining the raw address.
 * @param {string} ip
 * @returns {Promise<string>}
 */
export async function referral_ip_prefix_hash(ip: string): Promise<string> {

  return hash.hash_ip(ip_prefix(ip), env.session_secret())

}

/**
 * @description extract the strongest available payer identity from a PayPal payload.
 * @param {unknown} payload
 * @returns {string | null}
 */
export function paypal_payer_identity(payload: unknown): string | null {

  const payer_id = [
    ['payer', 'payer_id'],
    ['subscriber', 'payer_id'],
    ['payer_info', 'payer_id'],
    ['resource', 'payer', 'payer_id'],
    ['resource', 'subscriber', 'payer_id'],
  ].map(path => __string_at(payload, path)).find(Boolean)
  if (payer_id) return `paypal-id:${payer_id}`

  return paypal_payer_email(payload)

}

/**
 * @description extract a normalized PayPal payer email identity when one is present.
 * @param {unknown} payload
 * @returns {string | null}
 */
export function paypal_payer_email(payload: unknown): string | null {

  const email = [
    ['payer', 'email_address'],
    ['subscriber', 'email_address'],
    ['payer_info', 'email_address'],
    ['resource', 'payer', 'email_address'],
    ['resource', 'subscriber', 'email_address'],
  ].map(path => __string_at(payload, path)).find(Boolean)

  return email ? `paypal-email:${email}` : null

}

/**
 * @description mask a payout email for safe account and operator responses.
 * @param {string} email
 * @returns {string}
 */
export function mask_email(email: string): string {

  const [local, domain] = email.trim().toLowerCase().split('@')
  if (!local || !domain) return '***'
  return `${local.slice(0, 2)}${'*'.repeat(Math.max(local.length - 2, 3))}@${domain}`

}
