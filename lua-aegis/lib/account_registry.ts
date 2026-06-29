import { account_by_discord,
         account_by_id,
         account_create as db_account_create } from '@core/database/dal/accounts'
import type { account_plan } from '@/types'

// - account registry — thin shim over the Supabase-backed accounts DAL - \\
// - all functions are async to match the DB layer - \\

export interface account_record {
  uuid            : string
  // - migration 108: Discord optional (mirrors core/database/dal/account_registry.ts). - \\
  discord_id      : string | null
  email           : string | null
  username        : string
  plan            : account_plan
  reg_date_unix   : number
  expiry_date_unix: number
  server_region   : string
}

function _row_to_record(row: Awaited<ReturnType<typeof account_by_id>>): account_record | undefined {
  if (!row) return undefined
  return {
    uuid            : row.id,
    discord_id      : row.discord_id,
    email           : row.email,
    username        : row.username,
    plan            : row.plan,
    reg_date_unix   : row.reg_date_unix,
    expiry_date_unix: row.expiry_date_unix,
    server_region   : row.server_region,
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
 * @param {{ discord_id, email, username, server_region }} params
 * @returns {Promise<account_record>}
 */
export async function registry_create(params: {
  discord_id   : string
  email        : string | null
  username     : string
  server_region: string
}): Promise<account_record> {
  const now = Math.floor(Date.now() / 1000)

  const row = await db_account_create({
    discord_id        : params.discord_id,
    username          : params.username,
    handle            : null,
    email             : params.email,
    avatar            : null,
    plan              : 'free',
    api_key           : null,
    api_key_rotated_at: 0,
    server_region     : params.server_region,
    reg_date_unix     : now,
    expiry_date_unix  : 0,
    invite_history    : [],
  })

  return {
    uuid            : row.id,
    discord_id      : row.discord_id,
    email           : row.email,
    username        : row.username,
    plan            : row.plan,
    reg_date_unix   : row.reg_date_unix,
    expiry_date_unix: row.expiry_date_unix,
    server_region   : row.server_region,
  }
}
