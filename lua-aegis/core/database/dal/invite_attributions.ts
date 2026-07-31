import { get_supabase }                from '@core/database/supabase'
import type { invite_attribution_row,
              invite_qualify_result,
              invite_reverse_result }  from '@/models/db'

// - invite_attributions DAL (migration 125). set-once per invited account; the atomic qualify RPC does - \\
// - the payout. every function throws on a real DB error.                                               - \\

const __table = 'invite_attributions'

/**
 * @description open a pending attribution for a freshly-joined invitee. set-once: a duplicate (project,
 *   invitee) is tolerated (23505) and reported as false so callers don't treat it as an error.
 * @param {object} input - project_id, invitee_discord_id, inviter_discord_id, invite_code
 * @returns {Promise<boolean>} true when a new row was created
 */
export async function invite_attribution_open(input: {
  project_id        : string
  invitee_discord_id: string
  inviter_discord_id: string
  invite_code       : string | null
}): Promise<boolean> {

  const { error } = await get_supabase()
    .from(__table)
    .insert({
      project_id        : input.project_id,
      invitee_discord_id: input.invitee_discord_id,
      inviter_discord_id: input.inviter_discord_id,
      invite_code       : input.invite_code,
      status            : 'pending',
    })

  if (error) {
    if ((error as { code?: string }).code === '23505') return false   // - already attributed / self-invite check - \\
    // - the no-self CHECK constraint also rejects (23514) — treat as a benign non-open. - \\
    if ((error as { code?: string }).code === '23514') return false
    throw error
  }
  return true

}

/**
 * @description the attribution row for an invited account, if any.
 * @param {string} project_id
 * @param {string} invitee_discord_id
 * @returns {Promise<invite_attribution_row | null>}
 */
export async function invite_attribution_get(project_id: string, invitee_discord_id: string): Promise<invite_attribution_row | null> {

  const { data, error } = await get_supabase()
    .from(__table).select('*')
    .eq('project_id', project_id).eq('invitee_discord_id', invitee_discord_id)
    .maybeSingle()
  if (error) throw error
  return (data as invite_attribution_row | null) ?? null

}

/**
 * @description atomic qualify — flips a pending attribution to qualified exactly once, applies the
 *   reward, and returns the fulfilment signals (needs_key / needs_role) the caller acts on. idempotent.
 * @param {string} project_id
 * @param {string} invitee_discord_id
 * @returns {Promise<invite_qualify_result>}
 */
export async function invite_try_qualify(
  project_id        : string,
  invitee_discord_id: string,
  ip_prefix_hash   ?: string | null,
  visitor_hash     ?: string | null,
): Promise<invite_qualify_result> {

  // - the four-argument RPC lets the cluster cap see the invitee's network. callers with no visitor  - \\
  // - context (the bot's join-diff path) pass nothing and land on the back-compat delegate, which     - \\
  // - forwards nulls — cluster counting then skips them rather than guessing.                         - \\
  const { data, error } = await get_supabase()
    .rpc('invite_try_qualify', {
      p_project_id        : project_id,
      p_invitee_discord_id: invitee_discord_id,
      p_ip_prefix_hash    : ip_prefix_hash ?? null,
      p_visitor_hash      : visitor_hash   ?? null,
    })
  if (error) throw error
  return (data as invite_qualify_result) ?? { qualified: false }

}

/**
 * @description reverse a qualified attribution and claw the reward back. idempotent: a second call on
 *   an already-reversed row is a no-op. never drives a wallet negative — an over-spent balance leaves
 *   a clawback_deficit that the inviter's next earn absorbs.
 * @param {string} project_id
 * @param {string} invitee_discord_id
 * @param {string} reason              short audit string stored on the attribution
 * @returns {Promise<invite_reverse_result>}
 */
export async function invite_reverse_attribution(
  project_id        : string,
  invitee_discord_id: string,
  reason            : string,
): Promise<invite_reverse_result> {

  const { data, error } = await get_supabase()
    .rpc('invite_reverse_attribution', {
      p_project_id        : project_id,
      p_invitee_discord_id: invitee_discord_id,
      p_reason            : reason,
    })
  if (error) throw error
  return (data as invite_reverse_result) ?? { reversed: false }

}

/**
 * @description per-inviter counts for the public progress display: how many invited accounts qualified,
 *   and how many are still pending.
 * @param {string} project_id
 * @param {string} inviter_discord_id
 * @returns {Promise<{ qualified: number; pending: number }>}
 */
export async function invite_counts_for(project_id: string, inviter_discord_id: string): Promise<{ qualified: number; pending: number }> {

  const sb = get_supabase()
  const [q, p] = await Promise.all([
    sb.from(__table).select('id', { count: 'exact', head: true })
      .eq('project_id', project_id).eq('inviter_discord_id', inviter_discord_id).eq('status', 'qualified'),
    sb.from(__table).select('id', { count: 'exact', head: true })
      .eq('project_id', project_id).eq('inviter_discord_id', inviter_discord_id).eq('status', 'pending'),
  ])
  if (q.error) throw q.error
  if (p.error) throw p.error
  return { qualified: q.count ?? 0, pending: p.count ?? 0 }

}

/**
 * @description total reward already earned (summed reward_amount over qualified rows) for an inviter.
 * @param {string} project_id
 * @param {string} inviter_discord_id
 * @returns {Promise<number>}
 */
export async function invite_reward_earned(project_id: string, inviter_discord_id: string): Promise<number> {

  const { data, error } = await get_supabase()
    .from(__table).select('reward_amount')
    .eq('project_id', project_id).eq('inviter_discord_id', inviter_discord_id).eq('status', 'qualified')
  if (error) throw error
  return ((data as { reward_amount: number }[] | null) ?? []).reduce((s, r) => s + (r.reward_amount ?? 0), 0)

}

/**
 * @description project-wide attribution stats for the owner dashboard header: total / qualified /
 *   pending invite counts plus the number of distinct inviters who have at least one qualified invite.
 * @param {string} project_id
 * @returns {Promise<{ total: number; qualified: number; pending: number; active_inviters: number }>}
 */
export async function invite_project_stats(project_id: string): Promise<{ total: number; qualified: number; pending: number; active_inviters: number }> {

  const sb = get_supabase()
  const [total, qualified, pending, inviter_rows] = await Promise.all([
    sb.from(__table).select('id', { count: 'exact', head: true }).eq('project_id', project_id),
    sb.from(__table).select('id', { count: 'exact', head: true }).eq('project_id', project_id).eq('status', 'qualified'),
    sb.from(__table).select('id', { count: 'exact', head: true }).eq('project_id', project_id).eq('status', 'pending'),
    sb.from(__table).select('inviter_discord_id').eq('project_id', project_id).eq('status', 'qualified'),
  ])
  if (total.error)     throw total.error
  if (qualified.error) throw qualified.error
  if (pending.error)   throw pending.error
  if (inviter_rows.error) throw inviter_rows.error

  const uniq = new Set(((inviter_rows.data as { inviter_discord_id: string }[] | null) ?? []).map(r => r.inviter_discord_id))

  return {
    total          : total.count ?? 0,
    qualified      : qualified.count ?? 0,
    pending        : pending.count ?? 0,
    active_inviters: uniq.size,
  }

}
