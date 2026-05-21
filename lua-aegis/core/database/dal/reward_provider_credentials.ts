import { get_supabase }                       from '@core/database/supabase'
import type { reward_provider_credential_row } from '@/models/db'
import type { reward_provider }                from '@/models/idx/rewards.models'
import {
  credential_cache_get,
  credential_cache_seed,
  credential_cache_invalidate,
} from '@core/cache/reward_cache'

// - reward_provider_credentials DAL — owner-scoped credentials per provider. - \\
// - linked from reward_checkpoints.credential_id so rotating one row updates - \\
// - every checkpoint using that provider in one place.                       - \\
// -                                                                            - \\
// - Round 7: `credential_by_id` (hot read on every /callback via              - \\
// - resolve_provider_config) backed by Redis 5-min TTL cache. mutations         - \\
// - (insert/update/delete) invalidate the cache.                                - \\

export type { reward_provider_credential_row }

// !!! READS !!! \\

/**
 * @description fetch a single credential by id
 * @param {string} id
 * @returns {Promise<reward_provider_credential_row | null>}
 */
export async function credential_by_id(id: string): Promise<reward_provider_credential_row | null> {

  // - Redis-first: hot path at /callback (every checkpoint verification). - \\
  const cached = await credential_cache_get(id)
  if (cached) return cached

  const { data, error } = await get_supabase()
    .from('reward_provider_credentials')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  const row = (data as reward_provider_credential_row | null) ?? null
  if (row) await credential_cache_seed(row)
  return row

}

/**
 * @description list all credentials for an owner across providers
 * @param {string} owner_id
 * @returns {Promise<reward_provider_credential_row[]>}
 */
export async function credentials_by_owner(owner_id: string): Promise<reward_provider_credential_row[]> {

  const { data, error } = await get_supabase()
    .from('reward_provider_credentials')
    .select('*')
    .eq('owner_id', owner_id)
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data as reward_provider_credential_row[]) ?? []

}

/**
 * @description list credentials for a specific (owner, provider) pair
 * @param {string} owner_id
 * @param {reward_provider} provider
 * @returns {Promise<reward_provider_credential_row[]>}
 */
export async function credentials_by_owner_provider(
  owner_id: string,
  provider: reward_provider,
): Promise<reward_provider_credential_row[]> {

  const { data, error } = await get_supabase()
    .from('reward_provider_credentials')
    .select('*')
    .eq('owner_id', owner_id)
    .eq('provider', provider)
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data as reward_provider_credential_row[]) ?? []

}

// !!! WRITES !!! \\

/**
 * @description insert a new credential row
 * @param {Omit<reward_provider_credential_row, 'id' | 'created_at' | 'updated_at'>} row
 * @returns {Promise<reward_provider_credential_row>}
 */
export async function credential_insert(
  row: Omit<reward_provider_credential_row, 'id' | 'created_at' | 'updated_at'>,
): Promise<reward_provider_credential_row> {

  const { data, error } = await get_supabase()
    .from('reward_provider_credentials')
    .insert(row)
    .select()
    .single()

  if (error) throw error
  return data as reward_provider_credential_row

}

/**
 * @description partial update of a credential
 * @param {string} id
 * @param {Partial<Omit<reward_provider_credential_row, 'id' | 'owner_id' | 'created_at' | 'updated_at'>>} patch
 * @returns {Promise<reward_provider_credential_row | null>}
 */
export async function credential_update(
  id   : string,
  patch: Partial<Omit<reward_provider_credential_row, 'id' | 'owner_id' | 'created_at' | 'updated_at'>>,
): Promise<reward_provider_credential_row | null> {

  const { data, error } = await get_supabase()
    .from('reward_provider_credentials')
    .update(patch)
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw error
  const row = (data as reward_provider_credential_row | null) ?? null
  if (row) {
    // - invalidate + reseed so checkpoints fetching the credential mid-flight pick up the new   - \\
    // - token immediately. critical for security: rotated API tokens must not stay in cache.    - \\
    await credential_cache_invalidate(id)
    await credential_cache_seed(row)
  }
  return row

}

/**
 * @description delete a credential. caller MUST verify no checkpoints reference it
 *   (via reward_checkpoints.checkpoint_count_by_credential) — this function does not enforce.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function credential_delete(id: string): Promise<void> {

  const { error } = await get_supabase()
    .from('reward_provider_credentials')
    .delete()
    .eq('id', id)

  if (error) throw error
  await credential_cache_invalidate(id)

}
