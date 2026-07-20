import { get_redis }                         from '@core/cache/redis'
import { make_endpoint_cache }               from '@core/cache/_simple_endpoint_cache'
import { account_details_cache_invalidate }  from '@core/cache/account_details_cache'
import { proj_users_cache_invalidate }        from '@core/cache/projects_users_cache'

const __project_stats    = make_endpoint_cache('projects:project_stats', 15)
const __script_stats     = make_endpoint_cache('projects:script_stats', 15)
const __owner_analytics  = make_endpoint_cache('projects:analytics:owner', 60)
const __overview         = make_endpoint_cache('analytics:overview', 60)

async function __delete_pattern(pattern: string): Promise<void> {
  const redis = get_redis()
  if (!redis) return

  try {
    let cursor = '0'
    do {
      const result = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100)
      cursor = result[0]
      if (result[1].length > 0) await redis.del(...result[1])
    } while (cursor !== '0')
  } catch {
    // - cache invalidation is best effort - \\
  }
}

/**
 * @description invalidate every dashboard cache whose execution totals cross a reset boundary.
 * @param {string} owner_id
 * @param {{ id: string; script_ids: string[] }[]} projects
 * @returns {Promise<void>}
 */
export async function execution_metrics_cache_invalidate(

  owner_id: string,
  projects: { id: string; script_ids: string[] }[],

): Promise<void> {

  await Promise.all([
    account_details_cache_invalidate(owner_id),
    __owner_analytics.invalidate(owner_id),
    __overview.invalidate(owner_id),
    ...projects.flatMap(project => [
      __project_stats.invalidate(`${owner_id}:${project.id}`),
      proj_users_cache_invalidate(owner_id, project.id),
      __delete_pattern(`projects:user_stats:${project.id}:*`),
      ...project.script_ids.map(script_id => __script_stats.invalidate(`${owner_id}:${project.id}:${script_id}`)),
    ]),
  ]).catch(() => {})

}
