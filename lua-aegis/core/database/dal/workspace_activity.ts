import { get_supabase }                from '@core/database/supabase'
import type { workspace_activity_event } from '@/models'
import type { workspace_activity_row }   from '@/models/db'

// - workspace activity DAL — append-only log of collaborator dashboard mutations (script/project/user/  - \\
// - key/reward changes). record_workspace_activity is fire-and-forget like audit_log_insert: it NEVER    - \\
// - throws, so a broken activity sink can never fail the action it is logging. only collaborator actions  - \\
// - are recorded (owner actions are the common case and would just bloat the table) — the caller gates.   - \\

export interface workspace_activity_input {
  owner_id     : string
  actor_id     : string
  action       : string
  target_type ?: string | null
  target_label?: string | null
  metadata    ?: Record<string, unknown> | null
}

/**
 * @description append one collaborator activity event. fire-and-forget; never throws.
 * @param {workspace_activity_input} input
 * @returns {void}
 */
export function record_workspace_activity(input: workspace_activity_input): void {

  try {
    const __ins = get_supabase().from('workspace_activity').insert({
      owner_id    : input.owner_id,
      actor_id    : input.actor_id,
      action      : input.action,
      target_type : input.target_type  ?? null,
      target_label: input.target_label ?? null,
      metadata    : input.metadata     ?? null,
    })
    // - supabase-js builders are lazy thenables — wrap in Promise.resolve().then() to fire the INSERT. - \\
    void Promise.resolve(__ins).then(res => {
      const { error } = res as { error: { message: string } | null }
      if (error) console.error('[ - WORKSPACE_ACTIVITY - ] insert failed:', error.message)
    })
  } catch (e) {
    console.error('[ - WORKSPACE_ACTIVITY - ] insert threw:', (e as Error).message)
  }

}

/**
 * @description list recent activity for a single member inside an owner workspace, newest first.
 * @param {string} owner_id
 * @param {string} actor_id - the member whose actions to return
 * @param {number} limit
 * @returns {Promise<workspace_activity_event[]>}
 */
export async function workspace_activity_list(

  owner_id: string,
  actor_id: string,
  limit   : number = 50,

): Promise<workspace_activity_event[]> {

  const { data, error } = await get_supabase()
    .from('workspace_activity')
    .select('*')
    .eq('owner_id', owner_id)
    .eq('actor_id', actor_id)
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 200))

  if (error) throw error

  return ((data ?? []) as workspace_activity_row[]).map(row => ({
    id          : row.id,
    owner_id    : row.owner_id,
    actor_id    : row.actor_id,
    action      : row.action,
    target_type : row.target_type,
    target_label: row.target_label,
    metadata    : row.metadata,
    created_at  : row.created_at,
  }))

}
