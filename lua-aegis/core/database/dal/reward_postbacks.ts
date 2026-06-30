import { get_supabase }            from '@core/database/supabase'
import type { reward_postback_row } from '@/models/db'

// - reward_postbacks DAL — receives server-to-server postbacks from providers that don't - \\
// - use a callback-hash flow (Lootlabs). idempotency comes from the UNIQUE index on      - \\
// - (provider, unique_id); verify-time lookup uses the partial index on (click_id,        - \\
// - provider) WHERE consumed_at IS NULL.                                                   - \\

export type { reward_postback_row }

// !!! READS !!! \\

/**
 * @description find the most recent unconsumed postback for a (click_id, provider) tuple.
 *   used by Lootlabs verify_completion to confirm the visitor actually completed an ad
 *   before issuing the key.
 * @param {string} click_id
 * @param {string} provider
 * @returns {Promise<reward_postback_row | null>}
 */
export async function postback_find_unconsumed(
  click_id: string,
  provider: string,
): Promise<reward_postback_row | null> {

  const { data, error } = await get_supabase()
    .from('reward_postbacks')
    .select('*')
    .eq('click_id', click_id)
    .eq('provider', provider)
    .is('consumed_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw error
  return (data as reward_postback_row | null) ?? null

}

// !!! WRITES !!! \\

/**
 * @description insert a postback row. duplicates on (provider, unique_id) are silently
 *   ignored — that's the idempotency gate when a provider retries the same postback.
 *   the unique-violation pgcode is 23505; we swallow it and return null.
 * @param {Omit<reward_postback_row, 'id' | 'consumed_at' | 'created_at'>} row
 * @returns {Promise<reward_postback_row | null>} the inserted row, or null on duplicate
 */
export async function postback_insert_or_ignore(
  row: Omit<reward_postback_row, 'id' | 'consumed_at' | 'created_at'>,
): Promise<reward_postback_row | null> {

  const { data, error } = await get_supabase()
    .from('reward_postbacks')
    .insert(row)
    .select()
    .maybeSingle()

  if (error) {
    // - 23505 = unique_violation; treat as "already received this unique_id" - \\
    if ((error as { code?: string }).code === '23505') return null
    throw error
  }
  return (data as reward_postback_row | null) ?? null

}

/**
 * @description recent postback rows for an owner, latest first. backs the admin dashboard's
 *   "Last postback received" diagnostic shown on the Lootlabs panel (P2.11) — lets the owner
 *   see whether their postback URL is actually wired into Lootlabs's Advanced tab correctly.
 * @param {string} owner_id
 * @param {number} [limit]
 * @returns {Promise<reward_postback_row[]>}
 */
export async function postbacks_recent_by_owner(
  owner_id: string,
  limit    = 20,
): Promise<reward_postback_row[]> {

  const { data, error } = await get_supabase()
    .from('reward_postbacks')
    .select('*')
    .eq('owner_id', owner_id)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error
  return (data as reward_postback_row[]) ?? []

}

/**
 * @description atomically mark a postback consumed. compare-and-swap: only the caller that flips
 *   consumed_at from null → now wins, so two concurrent verifiers can never both claim one postback.
 * @param {string} id
 * @returns {Promise<boolean>} true = this caller won the consume; false = it was already consumed
 */
export async function postback_consume(id: string): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from('reward_postbacks')
    .update({ consumed_at: new Date().toISOString() })
    .eq('id', id)
    .is('consumed_at', null)                    // - CAS guard: only an UNconsumed row flips - \\
    .select('id')

  if (error) throw error
  return (data?.length ?? 0) > 0

}
