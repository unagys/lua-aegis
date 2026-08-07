import { get_supabase }                 from '@core/database/supabase'
import type { invite_wallet_row,
              invite_wallet_ledger_row,
              invite_payout_row,
              invite_redeem_result,
              invite_payout_result,
              invite_leaderboard_db_row } from '@/models/db'

// - invite economy DAL (migration 126): the inviter wallet, its append-only ledger, cash payouts, and    - \\
// - the leaderboard. all balance mutations go through the atomic RPCs — never a raw update here. every    - \\
// - function throws on a real DB error; callers treat a null / [] as a non-fatal miss.                    - \\

const __wallets  = 'invite_wallets'
const __ledger   = 'invite_wallet_ledger'
const __payouts  = 'invite_payouts'

/**
 * @description fetch an inviter's wallet for a project. null when they've never earned.
 * @param {string} project_id
 * @param {string} owner_discord_id
 * @returns {Promise<invite_wallet_row | null>}
 */
export async function invite_wallet_get(project_id: string, owner_discord_id: string): Promise<invite_wallet_row | null> {

  const { data, error } = await get_supabase()
    .from(__wallets).select('*')
    .eq('project_id', project_id).eq('owner_discord_id', owner_discord_id)
    .maybeSingle()
  if (error) throw error
  return (data as invite_wallet_row | null) ?? null

}

/**
 * @description matured (payout-eligible) balance for a cash wallet: balance minus earns still inside the
 *   maturation window. points wallets ignore this (they redeem immediately).
 * @param {string} project_id
 * @param {string} owner_discord_id
 * @param {number} balance - the wallet's current balance
 * @param {number} maturation_days
 * @returns {Promise<number>}
 */
export async function invite_wallet_matured(project_id: string, owner_discord_id: string, balance: number, maturation_days: number): Promise<number> {

  if (maturation_days <= 0) return balance
  const since = new Date(Date.now() - maturation_days * 86400 * 1000).toISOString()
  const { data, error } = await get_supabase()
    .from(__ledger).select('amount')
    .eq('project_id', project_id).eq('owner_discord_id', owner_discord_id).eq('kind', 'earn')
    .gt('created_at', since)
  if (error) throw error
  const unmatured = ((data as { amount: number }[] | null) ?? []).reduce((s, r) => s + (r.amount ?? 0), 0)
  return Math.max(balance - unmatured, 0)

}

/**
 * @description recent wallet ledger rows for an inviter (audit + earnings history), newest first.
 * @param {string} project_id
 * @param {string} owner_discord_id
 * @param {number} limit
 * @returns {Promise<invite_wallet_ledger_row[]>}
 */
export async function invite_ledger_list(project_id: string, owner_discord_id: string, limit = 20): Promise<invite_wallet_ledger_row[]> {

  const { data, error } = await get_supabase()
    .from(__ledger).select('*')
    .eq('project_id', project_id).eq('owner_discord_id', owner_discord_id)
    .order('created_at', { ascending: false }).limit(limit)
  if (error) throw error
  return (data as invite_wallet_ledger_row[] | null) ?? []

}

/**
 * @description project-wide recent ledger (owner audit view), newest first.
 * @param {string} project_id
 * @param {number} limit
 * @returns {Promise<invite_wallet_ledger_row[]>}
 */
export async function invite_ledger_recent(project_id: string, limit = 25): Promise<invite_wallet_ledger_row[]> {

  const { data, error } = await get_supabase()
    .from(__ledger).select('*')
    .eq('project_id', project_id)
    .order('created_at', { ascending: false }).limit(limit)
  if (error) throw error
  return (data as invite_wallet_ledger_row[] | null) ?? []

}

/**
 * @description a project's cash payout requests (owner audit view), newest first.
 * @param {string} project_id
 * @param {number} limit
 * @returns {Promise<invite_payout_row[]>}
 */
export async function invite_payouts_list(project_id: string, limit = 25): Promise<invite_payout_row[]> {

  const { data, error } = await get_supabase()
    .from(__payouts).select('*')
    .eq('project_id', project_id)
    .order('created_at', { ascending: false }).limit(limit)
  if (error) throw error
  return (data as invite_payout_row[] | null) ?? []

}

/**
 * @description whether a project has an immutable cash earn ledger entry. This remains true after
 *   reversals reduce the current budget spend back to zero.
 * @param {string} project_id
 * @returns {Promise<boolean>}
 */
export async function invite_cash_distribution_exists(project_id: string): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from(__ledger).select('id')
    .eq('project_id', project_id).eq('currency', 'cash').eq('kind', 'earn')
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data !== null

}

/**
 * @description a single payout row by id. used to prove project ownership before an owner settles it —
 *   the settle RPC takes only the payout id, so the scope check has to happen here.
 * @param {string} payout_id
 * @returns {Promise<invite_payout_row | null>}
 */
export async function invite_payout_by_id(payout_id: string): Promise<invite_payout_row | null> {

  const { data, error } = await get_supabase()
    .from(__payouts).select('*')
    .eq('id', payout_id)
    .maybeSingle()
  if (error) throw error
  return (data as invite_payout_row | null) ?? null

}

/**
 * @description atomic points redeem — debits the wallet and returns the fulfilment signals the caller
 *   acts on. idempotency is the balance check under the RPC row lock.
 * @param {string} project_id
 * @param {string} owner_discord_id
 * @param {number} units
 * @returns {Promise<invite_redeem_result>}
 */
export async function invite_wallet_redeem(project_id: string, owner_discord_id: string, units: number): Promise<invite_redeem_result> {

  const { data, error } = await get_supabase()
    .rpc('invite_wallet_redeem', { p_project_id: project_id, p_owner_discord_id: owner_discord_id, p_units: units })
  if (error) throw error
  return (data as invite_redeem_result) ?? { ok: false }

}

/**
 * @description atomic cash payout reservation from matured balance. returns the pending payout id.
 * @param {string} project_id
 * @param {string} owner_discord_id
 * @param {number} amount
 * @returns {Promise<invite_payout_result>}
 */
export async function invite_payout_request(project_id: string, owner_discord_id: string, amount: number): Promise<invite_payout_result> {

  const { data, error } = await get_supabase()
    .rpc('invite_payout_request', { p_project_id: project_id, p_owner_discord_id: owner_discord_id, p_amount: amount })
  if (error) throw error
  return (data as invite_payout_result) ?? { ok: false }

}

/**
 * @description settle a pending payout (paid / failed / reversed). failed + reversed refund the wallet.
 * @param {string} payout_id
 * @param {'paid' | 'failed' | 'reversed'} status
 * @param {string | null} provider_ref
 * @returns {Promise<{ ok: boolean; reason?: string; status?: string }>}
 */
export async function invite_payout_settle(payout_id: string, status: 'paid' | 'failed' | 'reversed', provider_ref: string | null): Promise<{ ok: boolean; reason?: string; status?: string }> {

  const { data, error } = await get_supabase()
    .rpc('invite_payout_settle', { p_payout_id: payout_id, p_status: status, p_provider_ref: provider_ref })
  if (error) throw error
  return (data as { ok: boolean; reason?: string; status?: string }) ?? { ok: false }

}

/**
 * @description top inviters for a project by qualified-invite count, with lifetime_earned when present.
 * @param {string} project_id
 * @param {number} limit
 * @returns {Promise<invite_leaderboard_db_row[]>}
 */
export async function invite_leaderboard(project_id: string, limit = 10): Promise<invite_leaderboard_db_row[]> {

  const { data, error } = await get_supabase()
    .rpc('invite_leaderboard', { p_project_id: project_id, p_limit: limit })
  if (error) throw error
  return (data as invite_leaderboard_db_row[] | null) ?? []

}
