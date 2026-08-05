import { get_supabase }                    from '@core/database/supabase'
import { decrypt_secret }                  from '@core/crypto/secret_cipher'
import type { referral_affiliate_row,
              referral_cash_ledger_row,
              referral_cash_wallet_row,
              referral_commission_row,
              referral_payout_row }        from '@/models/db'
import { __referral_affiliate_required_customers,
         __referral_affiliate_maturation_days,
         __referral_affiliate_min_payout_cents,
         __referral_affiliate_reapply_days,
         __referral_program_version } from '@/lib/referral/config'

type referral_affiliate_safe_row = Omit<referral_affiliate_row, 'payout_email_encrypted' | 'payout_email_hash'>
type referral_operator_payout_source = Omit<referral_payout_row, 'destination_email_hash'>

const __affiliate_safe_columns = 'account_id,status,primary_channel,source_url,promotion_description,program_version,terms_accepted_at,applied_at,reviewed_at,rejected_at,suspended_at,review_reason,payout_email_masked,created_at,updated_at'
const __payout_operator_columns = 'id,account_id,amount_cents,currency,status,provider,provider_ref,destination_email_encrypted,destination_email_masked,created_at,updated_at,paid_at'

export interface referral_affiliate_snapshot {
  affiliate             : referral_affiliate_safe_row | null
  cleared_customers     : number
  balance_cents         : number
  lifetime_earned_cents : number
  pending_cents         : number
  matured_cents         : number
  quarantined_cents     : number
  reserved_cents        : number
  paid_cents            : number
}

function __sum(rows: { amount?: number; commission_cents?: number; amount_cents?: number }[] | null): number {

  return (rows ?? []).reduce((total, row) => total
    + Number(row.amount ?? row.commission_cents ?? row.amount_cents ?? 0), 0)

}

/**
 * @description load affiliate progress and cash balances for one account.
 * @param {string} account_id
 * @returns {Promise<referral_affiliate_snapshot>}
 */
export async function referral_affiliate_snapshot_for(account_id: string): Promise<referral_affiliate_snapshot> {

  const sb           = get_supabase()
  const now_iso      = new Date().toISOString()
  const clear_before = new Date(Date.now() - __referral_affiliate_maturation_days * 86_400_000).toISOString()

  const [affiliate_result, cleared_result, wallet_result, pending_result, quarantined_result, reserved_result, paid_result] = await Promise.all([
    sb.from('referral_affiliates').select(__affiliate_safe_columns).eq('account_id', account_id).maybeSingle(),
    sb.from('referral_events').select('id', { count: 'exact', head: true })
      .eq('referrer_id', account_id).eq('status', 'qualified').lte('qualified_at', clear_before),
    sb.from('referral_cash_wallets').select('*').eq('account_id', account_id).maybeSingle(),
    sb.from('referral_commissions').select('commission_cents').eq('referrer_id', account_id)
      .eq('status', 'pending').gt('matures_at', now_iso),
    sb.from('referral_commissions').select('commission_cents').eq('referrer_id', account_id)
      .eq('status', 'quarantined'),
    sb.from('referral_payouts').select('amount_cents').eq('account_id', account_id).eq('status', 'pending'),
    sb.from('referral_payouts').select('amount_cents').eq('account_id', account_id).eq('status', 'paid'),
  ])

  const errors = [affiliate_result.error, cleared_result.error, wallet_result.error, pending_result.error,
    quarantined_result.error, reserved_result.error, paid_result.error].filter(Boolean)
  if (errors.length) throw errors[0]

  const wallet          = wallet_result.data as referral_cash_wallet_row | null
  const balance_cents   = Number(wallet?.balance_cents ?? 0)
  const pending_cents   = __sum(pending_result.data as { commission_cents?: number }[] | null)
  const suspended       = (affiliate_result.data as referral_affiliate_safe_row | null)?.status === 'suspended'

  return {
    affiliate             : affiliate_result.data as referral_affiliate_safe_row | null,
    cleared_customers     : cleared_result.count ?? 0,
    balance_cents,
    lifetime_earned_cents : Number(wallet?.lifetime_earned_cents ?? 0),
    pending_cents         : suspended ? 0 : pending_cents,
    matured_cents         : suspended ? 0 : Math.max(balance_cents - pending_cents, 0),
    quarantined_cents     : __sum(quarantined_result.data as { commission_cents?: number }[] | null)
      + (suspended ? Math.max(balance_cents, 0) : 0),
    reserved_cents        : __sum(reserved_result.data as { amount_cents?: number }[] | null),
    paid_cents            : __sum(paid_result.data as { amount_cents?: number }[] | null),
  }

}

/**
 * @description submit an eligible affiliate application through the atomic database transition.
 * @param {string} account_id
 * @param {{ primary_channel: string; source_url: string | null; promotion_description: string }} input
 * @returns {Promise<{ ok: boolean; reason?: string; status?: string; cleared?: number }>}
 */
export async function referral_affiliate_apply(account_id: string, input: {
  primary_channel       : string
  source_url            : string | null
  promotion_description : string
}): Promise<{ ok: boolean; reason?: string; status?: string; cleared?: number }> {

  const { data, error } = await get_supabase().rpc('referral_affiliate_apply', {
    p_account_id           : account_id,
    p_primary_channel      : input.primary_channel,
    p_source_url           : input.source_url,
    p_promotion_description: input.promotion_description,
    p_required_customers   : __referral_affiliate_required_customers,
    p_clear_days           : __referral_affiliate_maturation_days,
    p_reapply_days         : __referral_affiliate_reapply_days,
    p_program_version      : __referral_program_version,
  })
  if (error) throw error
  return (data ?? { ok: false, reason: 'unknown' }) as { ok: boolean; reason?: string; status?: string; cleared?: number }

}

/**
 * @description list one account's append-only cash ledger before an optional cursor.
 * @param {string} account_id
 * @param {string | null} before
 * @param {number} limit
 * @returns {Promise<referral_cash_ledger_row[]>}
 */
export async function referral_cash_ledger_for(account_id: string, before: string | null, limit: number): Promise<referral_cash_ledger_row[]> {

  let query = get_supabase().from('referral_cash_ledger').select('*').eq('account_id', account_id)
    .order('created_at', { ascending: false }).limit(limit)
  if (before) query = query.lt('created_at', before)
  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as referral_cash_ledger_row[]

}

/**
 * @description atomically reserve matured cash for a manual PayPal payout.
 * @param {string} account_id
 * @param {{ amount_cents: number; encrypted: string; hashed: string; masked: string }} input
 * @returns {Promise<{ ok: boolean; reason?: string; payout_id?: string }>}
 */
export async function referral_payout_request(account_id: string, input: {
  amount_cents: number
  encrypted   : string
  hashed      : string
  masked      : string
}): Promise<{ ok: boolean; reason?: string; payout_id?: string }> {

  const { data, error } = await get_supabase().rpc('referral_payout_request', {
    p_account_id                  : account_id,
    p_amount_cents                : input.amount_cents,
    p_min_payout_cents            : __referral_affiliate_min_payout_cents,
    p_destination_email_encrypted : input.encrypted,
    p_destination_email_hash      : input.hashed,
    p_destination_email_masked    : input.masked,
  })
  if (error) throw error
  return (data ?? { ok: false, reason: 'unknown' }) as { ok: boolean; reason?: string; payout_id?: string }

}

export interface referral_operator_queue {
  affiliates : referral_affiliate_safe_row[]
  commissions: referral_commission_row[]
  payouts    : (Omit<referral_payout_row, 'destination_email_encrypted' | 'destination_email_hash'> & {
    destination_email: string | null
  })[]
}

/**
 * @description load the bounded operator queue, including decrypted payout destinations.
 * @returns {Promise<referral_operator_queue>}
 */
export async function referral_operator_queue(): Promise<referral_operator_queue> {

  const sb = get_supabase()
  const [review_result, verified_result, commissions_result, payouts_result] = await Promise.all([
    sb.from('referral_affiliates').select(__affiliate_safe_columns).in('status', ['under_review', 'suspended']).order('applied_at', { ascending: true }).limit(100),
    sb.from('referral_affiliates').select(__affiliate_safe_columns).eq('status', 'verified').order('updated_at', { ascending: false }).limit(100),
    sb.from('referral_commissions').select('*').eq('status', 'quarantined').order('created_at', { ascending: true }).limit(100),
    sb.from('referral_payouts').select(__payout_operator_columns).eq('status', 'pending').order('created_at', { ascending: true }).limit(100),
  ])
  if (review_result.error) throw review_result.error
  if (verified_result.error) throw verified_result.error
  if (commissions_result.error) throw commissions_result.error
  if (payouts_result.error) throw payouts_result.error

  return {
    affiliates : [...(review_result.data ?? []), ...(verified_result.data ?? [])] as referral_affiliate_safe_row[],
    commissions: (commissions_result.data ?? []) as referral_commission_row[],
    payouts    : ((payouts_result.data ?? []) as referral_operator_payout_source[]).map(row => {

      const { destination_email_encrypted, ...safe_row } = row
      return {
        ...safe_row,
        destination_email: decrypt_secret(destination_email_encrypted),
      }

    }),
  }

}

/**
 * @description execute an operator affiliate status transition.
 * @param {string} account_id
 * @param {string} actor_id
 * @param {string} action
 * @param {string} reason
 * @returns {Promise<{ ok: boolean; reason?: string; status?: string }>}
 */
export async function referral_affiliate_review(account_id: string, actor_id: string, action: string, reason: string): Promise<{ ok: boolean; reason?: string; status?: string }> {

  const { data, error } = await get_supabase().rpc('referral_affiliate_review', {
    p_account_id         : account_id,
    p_actor_id           : actor_id,
    p_action             : action,
    p_reason             : reason,
    p_required_customers : __referral_affiliate_required_customers,
    p_clear_days         : __referral_affiliate_maturation_days,
  })
  if (error) throw error
  return data as { ok: boolean; reason?: string; status?: string }

}

/**
 * @description release one quarantined commission after operator review.
 * @param {string} commission_id
 * @param {string} actor_id
 * @param {string} reason
 * @returns {Promise<{ ok: boolean; reason?: string; status?: string }>}
 */
export async function referral_commission_release(commission_id: string, actor_id: string, reason: string): Promise<{ ok: boolean; reason?: string; status?: string }> {

  const { data, error } = await get_supabase().rpc('referral_commission_release', {
    p_commission_id: commission_id,
    p_actor_id     : actor_id,
    p_reason       : reason,
  })
  if (error) throw error
  return data as { ok: boolean; reason?: string; status?: string }

}

/**
 * @description settle one pending payout as paid, failed, or reversed.
 * @param {string} payout_id
 * @param {string} status
 * @param {string} provider_ref
 * @param {string} actor_id
 * @returns {Promise<{ ok: boolean; reason?: string; status?: string }>}
 */
export async function referral_payout_settle(payout_id: string, status: string, provider_ref: string, actor_id: string): Promise<{ ok: boolean; reason?: string; status?: string }> {

  const { data, error } = await get_supabase().rpc('referral_payout_settle', {
    p_payout_id  : payout_id,
    p_status     : status,
    p_provider_ref: provider_ref,
    p_actor_id   : actor_id,
  })
  if (error) throw error
  return data as { ok: boolean; reason?: string; status?: string }

}
