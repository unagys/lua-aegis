import { account_by_discord,
         account_by_id,
         account_update,
         account_create as db_account_create } from '@core/database/dal/accounts'
import type { account_plan }                  from '@/models'
import type { account_status }                 from '@/models/db'
import { generate_hex_token }                  from '@core/integrations/rewards/key_gen'

// - account registry — thin shim over the Supabase-backed accounts DAL - \\
// - all functions are async to match the DB layer - \\

export interface account_record {
  uuid            : string
  discord_id      : string
  email           : string | null
  username        : string
  plan            : account_plan
  status          : account_status
  reg_date_unix   : number
  expiry_date_unix: number
  server_region   : string
  // - migration 078: monthly obfuscation quota counter. obf_count = consumed this UTC month;       - \\
  // - obf_period = stored 'YYYY-MM' (null until first consume). dashboard /scripts page reads      - \\
  // - both to derive remaining quota; the period field lets the UI handle UTC-month rollover the   - \\
  // - same way the server-side RPC does (reset to 0 when stored period != current).                 - \\
  obf_count      ?: number | null
  obf_period     ?: string | null
}

// - migration 072 left the legacy 'enterprise' value in the postgres enum (additive-only — pg can't  - \\
// - drop enum values without a full type rewrite). normalize any leftover legacy rows to 'max' here   - \\
// - so the rest of the codebase only ever sees the five canonical plans.                               - \\
function _normalize_plan(raw: string): account_plan {
  return (raw === 'enterprise' ? 'max' : raw) as account_plan
}

function _row_to_record(row: Awaited<ReturnType<typeof account_by_id>>): account_record | undefined {
  if (!row) return undefined
  // - obf_count/obf_period defaulted at this layer so callers can treat them as always-present       - \\
  // - even on rows predating migration 078. dashboard /scripts page reads them via /accounts/details. - \\
  const __r = row as typeof row & { obf_count?: number | null; obf_period?: string | null }
  return {
    uuid            : row.id,
    discord_id      : row.discord_id,
    email           : row.email,
    username        : row.username,
    plan            : _normalize_plan(row.plan),
    status          : row.status,
    reg_date_unix   : row.reg_date_unix,
    expiry_date_unix: row.expiry_date_unix,
    server_region   : row.server_region,
    obf_count       : __r.obf_count  ?? 0,
    obf_period      : __r.obf_period ?? null,
  }
}

/**
 * @description look up account by Discord snowflake
 * @param {string} discord_id
 * @returns {Promise<account_record | undefined>}
 */
export async function registry_by_discord(discord_id: string): Promise<account_record | undefined> {
  const row = await account_by_discord(discord_id)
  return _row_to_record(row)
}

/**
 * @description look up account by account UUID
 * @param {string} uuid
 * @returns {Promise<account_record | undefined>}
 */
export async function registry_by_uuid(uuid: string): Promise<account_record | undefined> {
  const row = await account_by_id(uuid)
  return _row_to_record(row)
}

/**
 * @description create and persist a new account
 * @param {{ discord_id, email, username, server_region, plan? }} params
 * @returns {Promise<account_record>}
 */
export async function registry_create(params: {
  discord_id      : string
  email           : string | null
  username        : string
  handle         ?: string | null
  avatar          : string | null
  server_region   : string
  plan           ?: account_plan
  expiry_date_unix?: number
}): Promise<account_record> {
  const now = Math.floor(Date.now() / 1000)

  const row = await db_account_create({
    discord_id      : params.discord_id,
    username        : params.username,
    handle          : params.handle ?? null,
    email           : params.email,
    avatar          : params.avatar,
    plan              : params.plan ?? 'free',
    api_key           : null,
    api_key_rotated_at: 0,
    server_region     : params.server_region,
    reg_date_unix   : now,
    expiry_date_unix: params.expiry_date_unix ?? 0,
    invite_history  : [],
  })

  return {
    uuid            : row.id,
    discord_id      : row.discord_id,
    email           : row.email,
    username        : row.username,
    plan            : _normalize_plan(row.plan),
    status          : row.status,
    reg_date_unix   : row.reg_date_unix,
    expiry_date_unix: row.expiry_date_unix,
    server_region   : row.server_region,
  }
}

/**
 * @description update account plan by UUID
 * @param {string} uuid
 * @param {account_plan} plan
 * @param {number} [expiry_date_unix]
 * @returns {Promise<void>}
 */
export async function registry_update_plan(uuid: string, plan: account_plan, expiry_date_unix?: number): Promise<void> {
  await account_update(uuid, { plan, ...(expiry_date_unix ? { expiry_date_unix } : {}) })
}

/**
 * @description return the owner's per-account postback_token, generating + persisting a fresh
 *   32-hex if one doesn't exist yet. token is the secret path component in /ads/postback/<token>
 *   that providers (Lootlabs) hit when a click completes. unguessable URLs are the only auth —
 *   Lootlabs doesn't sign postbacks.
 * @param {string} uuid
 * @returns {Promise<string | null>} the token, or null if the account doesn't exist
 */
export async function ensure_postback_token(uuid: string): Promise<string | null> {

  const row = await account_by_id(uuid)
  if (!row)               return null
  if (row.postback_token) return row.postback_token

  const token = generate_hex_token()
  await account_update(uuid, { postback_token: token })
  return token

}
