import { randomBytes }        from 'node:crypto'
import { env }                from '@/lib/env'
import type { invite_milestone,
              invite_qualify_mode,
              invite_reward_type } from '@/models/db'

// - invite-rewards defaults + small helpers shared by the controllers. one source of truth so the       - \\
// - dashboard form, the public page, and the qualify path all agree on the same numbers.                - \\

export const __invite_default_reward_amount = 3
export const __invite_default_qualify_mode: invite_qualify_mode = 'redeem'
export const __invite_default_reward_type : invite_reward_type  = 'whitelist_days'
export const __invite_default_cap          = 30
export const __invite_default_min_age_days = 7
export const __invite_default_milestones: invite_milestone[] = []

// - economy (rate / points / cash) defaults, migration 126. rate_per_invite 0 → falls back to            - \\
// - reward_amount. budget_cap 0 → unlimited (points only; cash requires a positive cap).                 - \\
export const __invite_default_rate_per_invite      = 1
export const __invite_default_redeem_reward_type   = 'whitelist_days'
export const __invite_default_points_per_unit      = 1
export const __invite_default_budget_cap           = 0
export const __invite_default_min_payout_threshold = 0
export const __invite_default_maturation_days      = 7
export const __invite_default_payout_provider      = 'paypal'

// - discord epoch (2015-01-01) — snowflake >> 22 + this = creation ms. used to gate too-fresh alt        - \\
// - accounts server-side (never trust a client-sent age).                                               - \\
const __discord_epoch_ms = 1420070400000

/**
 * @description creation time (unix ms) encoded in a Discord snowflake id. null when the id isn't a
 *   plausible snowflake.
 * @param {string} discord_id
 * @returns {number | null}
 */
export function discord_account_created_ms(discord_id: string): number | null {

  if (!/^\d{17,20}$/.test(discord_id)) return null
  try {
    const ms = Number((BigInt(discord_id) >> 22n)) + __discord_epoch_ms
    return Number.isFinite(ms) ? ms : null
  } catch {
    return null
  }

}

/**
 * @description whether a Discord account is at least min_days old (server-time). unknown snowflake →
 *   treated as too new (fail-closed).
 * @param {string} discord_id
 * @param {number} min_days
 * @returns {boolean}
 */
export function invite_account_old_enough(discord_id: string, min_days: number): boolean {

  if (min_days <= 0) return true
  const created = discord_account_created_ms(discord_id)
  if (created === null) return false
  return Date.now() - created >= min_days * 86400 * 1000

}

/**
 * @description absolute public URL of the invite page for a slug (apex host).
 * @param {string} slug
 * @returns {string}
 */
export function invite_page_url(slug: string): string {

  return `${env.app_url.replace(/\/+$/, '')}/invite/${slug}`

}

// - human-readable slug alphabet (lowercase + digits, no ambiguous chars). - \\
const __slug_alphabet = 'abcdefghijkmnpqrstuvwxyz23456789'

/**
 * @description build a random n-char slug for a fresh invite config. lowercase + digits so it reads
 *   cleanly in a shared URL.
 * @param {number} len
 * @returns {string}
 */
export function invite_build_slug(len = 8): string {

  const bytes = randomBytes(len)
  return Array.from(bytes).map(b => __slug_alphabet[b % __slug_alphabet.length]).join('')

}

/**
 * @description opaque, unguessable token used in the public API URLs so the raw project uuid + slug are
 *   never the addressable id. 32 hex chars.
 * @returns {string}
 */
export function invite_new_token(): string {

  return randomBytes(16).toString('hex')

}
