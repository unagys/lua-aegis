import { get_supabase }                      from '@core/database/supabase'
import type { execution_reset_result,
              execution_reset_scope }       from '@/models'
import type { execution_reset_row }          from '@/models/db'

/**
 * @description create a logical execution reset using stable script locking in the database.
 * @param {object} input
 * @returns {Promise<execution_reset_result>}
 */
export async function execution_reset_create(input: {
  owner_id   : string
  actor_id   : string
  scope_type : execution_reset_scope
  project_id?: string | null
  script_id ?: string | null
}): Promise<execution_reset_result> {

  const { data, error } = await get_supabase().rpc('reset_execution_metrics', {
    p_owner_id  : input.owner_id,
    p_actor_id  : input.actor_id,
    p_scope_type: input.scope_type,
    p_project_id: input.project_id ?? null,
    p_script_id : input.script_id  ?? null,
  })

  if (error) throw error
  const row = data as execution_reset_row
  return {
    reset_id              : row.id,
    reset_at              : row.reset_at,
    scope_type            : row.scope_type,
    affected_project_count: row.affected_project_count,
    affected_script_count : row.affected_script_count,
    affected_user_count   : row.affected_user_count,
  }

}

/**
 * @description return the current effective generation count for one user.
 * @param {string} user_id
 * @returns {Promise<number>}
 */
export async function execution_effective_user_count(user_id: string): Promise<number> {

  const { data, error } = await get_supabase().rpc('execution_effective_user_count', { p_user_id: user_id })
  if (error) throw error
  return Number(data ?? 0)

}

/**
 * @description return effective generation counts for many users in one database request.
 * @param {{ id: string; total_executions: number }[]} users
 * @returns {Promise<Map<string, number>>}
 */
export async function execution_effective_user_counts(

  users: { id: string; total_executions: number }[],

): Promise<Map<string, number>> {

  if (users.length === 0) return new Map()
  const result  = new Map(users.map(user => [user.id, user.total_executions]))
  const batches = Array.from({ length: Math.ceil(users.length / 500) }, (_, index) =>
    users.slice(index * 500, index * 500 + 500).map(user => user.id),
  )

  for (let index = 0; index < batches.length; index += 8) {
    const responses = await Promise.all(batches.slice(index, index + 8).map(p_user_ids =>
      get_supabase().rpc('execution_effective_user_counts', { p_user_ids }),
    ))
    for (const response of responses) {
      if (response.error) continue
      for (const row of (response.data ?? []) as { user_id: string; executions: number | string }[]) {
        result.set(row.user_id, Number(row.executions))
      }
    }
  }

  return result

}

/**
 * @description load reset boundaries applicable to a set of projects for chart filtering.
 * @param {string} owner_id
 * @param {string[]} project_ids
 * @returns {Promise<execution_reset_row[]>}
 */
export async function execution_resets_for_projects(

  owner_id   : string,
  project_ids: string[],

): Promise<execution_reset_row[]> {

  if (project_ids.length === 0) return []
  const { data, error } = await get_supabase()
    .from('execution_resets')
    .select('*')
    .eq('owner_id', owner_id)
    .or(`scope_type.eq.workspace,project_id.in.(${project_ids.join(',')})`)
    .order('reset_at', { ascending: false })

  if (error) throw error
  return (data ?? []) as execution_reset_row[]

}
