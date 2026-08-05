import { randomBytes }   from 'node:crypto'
import { get_supabase }  from '@core/database/supabase'
import type { account_record } from '@/models/db'
import { __referral_per_referral_credit_cents,
         __referral_per_referral_obf,
         __referral_milestones,
         __referral_program_version,
         __referral_affiliate_commission_bps,
         __referral_affiliate_payment_limit,
         __referral_affiliate_maturation_days,
         __referral_risk_max_signups_per_ip,
         __referral_risk_payments_per_hour,
         __referral_risk_refund_min_payments,
         __referral_risk_refund_rate_pct }       from '@/lib/referral/config'

// - referrals DAL — share codes, attribution events, and the atomic reward RPCs (migration 120). all  - \\
// - functions throw on a real DB error; callers treat a null/false as a non-fatal miss.                - \\

// - unambiguous uppercase code alphabet (no 0/O/1/I) so codes are easy to read + share out loud. - \\
const __code_alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const __code_length   = 8

/**
 * @description generate a random 8-char share code from the unambiguous alphabet.
 * @returns {string}
 */
function __gen_code(): string {

  const bytes = randomBytes(__code_length)
  return Array.from(bytes).map(b => __code_alphabet[b % __code_alphabet.length]).join('')

}

/**
 * @description return the account's share code, lazily generating + persisting one on first call.
 *   retries on the (astronomically unlikely) unique collision; re-reads if another request set the
 *   code concurrently.
 * @param {string} account_id
 * @returns {Promise<string | null>} the code, or null if the account doesn't exist
 */
export async function referral_ensure_code(account_id: string): Promise<string | null> {

  const sb = get_supabase()

  const { data: existing, error: read_err } = await sb
    .from('accounts').select('referral_code').eq('id', account_id).maybeSingle()
  if (read_err) throw read_err
  if (!existing) return null
  if (existing.referral_code) return existing.referral_code as string

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = __gen_code()
    const { data, error } = await sb
      .from('accounts')
      .update({ referral_code: code, updated_at: new Date().toISOString() })
      .eq('id', account_id)
      .is('referral_code', null)
      .select('referral_code')
      .maybeSingle()

    if (error) {
      if ((error as { code?: string }).code === '23505') continue   // - code collision, retry - \\
      throw error
    }
    if (data?.referral_code) return data.referral_code as string

    // - no row updated → another request set the code first; re-read and return it. - \\
    const { data: reread } = await sb
      .from('accounts').select('referral_code').eq('id', account_id).maybeSingle()
    if (reread?.referral_code) return reread.referral_code as string
  }

  return null

}

/**
 * @description resolve the account that owns a share code. null when the code is unknown.
 * @param {string} code
 * @returns {Promise<account_record | null>}
 */
export async function referral_by_code(code: string): Promise<account_record | null> {

  const { data, error } = await get_supabase()
    .from('accounts').select('*').eq('referral_code', code).maybeSingle()
  if (error) throw error
  return (data as account_record | null) ?? null

}

/**
 * @description attach a brand-new referred account to its referrer: sets referred_by (set-once, only
 *   when currently null), grants the new-user bonus obfuscations + first-purchase discount, and opens
 *   a pending referral event. safe to call once at signup — no-ops if already attached.
 * @param {{ referred_id: string; referrer_id: string; bonus_obf: number; discount_pct: number; attribution_ip_prefix_hash: string | null }} input
 * @returns {Promise<boolean>} true when the account was freshly attached
 */
export async function referral_link_new_user(input: {
  referred_id : string
  referrer_id : string
  bonus_obf   : number
  discount_pct: number
  attribution_ip_prefix_hash: string | null
}): Promise<boolean> {

  const { data, error } = await get_supabase().rpc('referral_link_new_user', {
    p_referred_id                : input.referred_id,
    p_referrer_id                : input.referrer_id,
    p_bonus_obf                  : input.bonus_obf,
    p_discount_pct               : input.discount_pct,
    p_program_version            : __referral_program_version,
    p_attribution_ip_prefix_hash : input.attribution_ip_prefix_hash,
  })
  if (error) throw error
  return (data as { linked?: boolean } | null)?.linked === true

}

/**
 * @description atomically qualify a referred account from a completed payment and create the proper
 *   standard reward or affiliate commission. the payment ID is the idempotency boundary.
 * @param {string} referred_id
 * @param {string} payment_id
 * @returns {Promise<boolean>} true when the payment was processed
 */
export async function referral_process_payment(referred_id: string, payment_id: string): Promise<boolean> {

  const { data, error } = await get_supabase().rpc('referral_process_payment', {
    p_referred_id      : referred_id,
    p_payment_id       : payment_id,
    p_base_credit_cents: __referral_per_referral_credit_cents,
    p_base_obf         : __referral_per_referral_obf,
    p_milestones       : __referral_milestones,
    p_commission_bps   : __referral_affiliate_commission_bps,
    p_payment_limit    : __referral_affiliate_payment_limit,
    p_maturation_days  : __referral_affiliate_maturation_days,
    p_ip_signup_limit  : __referral_risk_max_signups_per_ip,
    p_velocity_limit   : __referral_risk_payments_per_hour,
    p_refund_min_payments: __referral_risk_refund_min_payments,
    p_refund_rate_pct  : __referral_risk_refund_rate_pct,
  })
  if (error) throw error
  return (data as { processed?: boolean } | null)?.processed === true

}

/**
 * @description reverse referral rewards and cash commission for a refunded payment.
 * @param {string} payment_id
 * @param {string} reason
 * @returns {Promise<boolean>} true when any referral state was reversed
 */
export async function referral_reverse_payment(payment_id: string, reason: string): Promise<boolean> {

  const { data, error } = await get_supabase().rpc('referral_reverse_payment', {
    p_payment_id: payment_id,
    p_reason    : reason,
  })
  if (error) throw error
  return (data as { reversed?: boolean } | null)?.reversed === true

}

/**
 * @description debit store credit at a confirmed purchase (floored at 0 server-side).
 * @param {string} account_id
 * @param {number} cents
 * @returns {Promise<void>}
 */
export async function referral_consume_credit(account_id: string, cents: number): Promise<void> {

  if (cents <= 0) return
  const { error } = await get_supabase().rpc('referral_consume_credit', { p_account_id: account_id, p_cents: cents })
  if (error) throw error

}

export interface referral_reservation {
  discount_pct   : number
  credit_reserved: number
}

/**
 * @description atomically cancel one pending PayPal checkout and restore its reserved referral perks.
 * @param {string} account_id
 * @param {string} reference
 * @returns {Promise<boolean>}
 */
export async function referral_cancel_checkout(account_id: string, reference: string): Promise<boolean> {

  const { data, error } = await get_supabase().rpc('referral_cancel_checkout', {
    p_account_id: account_id,
    p_reference : reference,
  })
  if (error) throw error
  return (data as { ok?: boolean } | null)?.ok === true

}

/**
 * @description ATOMICALLY reserve a checkout's referral perks: claim the one-time first-purchase
 *   discount + debit up to `credit_cents` of store credit, bounded by the live balance under a row
 *   lock. returns exactly what was reserved so the caller charges that amount — kills the concurrent
 *   double-spend. null when the account is gone. release via referral_release_checkout on abandon.
 * @param {string} account_id
 * @param {number} credit_cents - the credit the caller WANTS to apply (already capped by pricing)
 * @returns {Promise<referral_reservation | null>}
 */
export async function referral_reserve_checkout(account_id: string, credit_cents: number): Promise<referral_reservation | null> {

  const { data, error } = await get_supabase().rpc('referral_reserve_checkout', { p_account_id: account_id, p_credit_cents: Math.max(0, Math.floor(credit_cents)) })
  if (error) throw error
  const row = data as { found?: boolean; discount_pct?: number; credit_reserved?: number } | null
  if (!row?.found) return null
  return { discount_pct: row.discount_pct ?? 0, credit_reserved: row.credit_reserved ?? 0 }

}

/**
 * @description undo a reservation when the order never completes (provider create failed, pending
 *   insert failed, or checkout abandoned): restore the credit + the discount. no-op-safe.
 * @param {string} account_id
 * @param {number} credit_cents - the credit that was reserved
 * @param {number} discount_pct - the discount that was claimed
 * @returns {Promise<void>}
 */
export async function referral_release_checkout(account_id: string, credit_cents: number, discount_pct: number): Promise<void> {

  if (credit_cents <= 0 && discount_pct <= 0) return
  const { error } = await get_supabase().rpc('referral_release_checkout', { p_account_id: account_id, p_credit_cents: Math.max(0, Math.floor(credit_cents)), p_discount_pct: Math.max(0, Math.floor(discount_pct)) })
  if (error) throw error

}

/**
 * @description restore store credit spent on a purchase that was later refunded.
 * @param {string} account_id
 * @param {number} cents
 * @returns {Promise<void>}
 */
export async function referral_add_credit(account_id: string, cents: number): Promise<void> {

  if (cents <= 0) return
  const { error } = await get_supabase().rpc('referral_add_credit', { p_account_id: account_id, p_cents: cents })
  if (error) throw error

}

export interface referral_counts {
  referred_total : number
  qualified_count: number
  pending_count  : number
}

/**
 * @description count a referrer's events by status (for the dashboard stats card).
 * @param {string} referrer_id
 * @returns {Promise<referral_counts>}
 */
export async function referral_counts_for(referrer_id: string): Promise<referral_counts> {

  const sb = get_supabase()
  const [total, qualified, pending] = await Promise.all([
    sb.from('referral_events').select('id', { count: 'exact', head: true }).eq('referrer_id', referrer_id),
    sb.from('referral_events').select('id', { count: 'exact', head: true }).eq('referrer_id', referrer_id).eq('status', 'qualified'),
    sb.from('referral_events').select('id', { count: 'exact', head: true }).eq('referrer_id', referrer_id).eq('status', 'pending'),
  ])

  return {
    referred_total : total.count     ?? 0,
    qualified_count: qualified.count ?? 0,
    pending_count  : pending.count   ?? 0,
  }

}

export interface referral_leaderboard_row {
  referrer_id    : string
  qualified_count: number
}

/**
 * @description top referrers by qualified count via the leaderboard RPC. since=null → all-time.
 * @param {string | null} since_iso - window start (ISO) or null for all-time
 * @param {number} limit
 * @returns {Promise<referral_leaderboard_row[]>}
 */
export async function referral_leaderboard(since_iso: string | null, limit: number): Promise<referral_leaderboard_row[]> {

  const { data, error } = await get_supabase().rpc('referral_leaderboard', { p_since: since_iso, p_limit: limit })
  if (error) throw error
  return ((data as { referrer_id: string; qualified_count: number }[] | null) ?? []).map(r => ({
    referrer_id    : r.referrer_id,
    qualified_count: Number(r.qualified_count),
  }))

}

export interface referral_account_brief {
  id               : string
  username         : string
  avatar           : string | null
  custom_avatar_url: string | null
  discord_id       : string | null
}

/**
 * @description fetch the display fields (for avatar + name) of the leaderboard's referrer accounts.
 * @param {string[]} ids
 * @returns {Promise<referral_account_brief[]>}
 */
export async function referral_accounts_brief(ids: string[]): Promise<referral_account_brief[]> {

  if (!ids.length) return []
  const { data, error } = await get_supabase()
    .from('accounts')
    .select('id, username, avatar, custom_avatar_url, discord_id')
    .in('id', ids)
  if (error) throw error
  return (data as referral_account_brief[]) ?? []

}
