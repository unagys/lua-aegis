import { get_supabase } from '@core/database/supabase'

// - user_discord_tokens DAL — Discord OAuth tokens per account, for guild enumeration. - \\
// - tokens are stored AES-256-GCM encrypted via discord_token_cipher; this DAL handles the - \\
// - encrypted form only. encrypt/decrypt happens in the controller / helper layer.          - \\

export interface user_discord_token_row {
  account_id        : string
  access_token_enc  : string
  refresh_token_enc : string
  expires_at        : string      // - iso timestamp - \\
  scope             : string
  updated_at        : string
}

/**
 * @description fetch the encrypted token row for an account, or null if not granted yet.
 * @param {string} account_id
 * @returns {Promise<user_discord_token_row | null>}
 */
export async function user_discord_token_get(account_id: string): Promise<user_discord_token_row | null> {

  const { data, error } = await get_supabase()
    .from('user_discord_tokens')
    .select('*')
    .eq('account_id', account_id)
    .maybeSingle()

  if (error) throw error
  return (data as user_discord_token_row | null) ?? null

}

/**
 * @description upsert (insert or update) the token row for an account. caller passes already-encrypted values.
 * @param {string} account_id
 * @param {{ access_token_enc: string; refresh_token_enc: string; expires_at: string; scope: string }} patch
 * @returns {Promise<user_discord_token_row>}
 */
export async function user_discord_token_upsert(

  account_id: string,
  patch     : { access_token_enc: string; refresh_token_enc: string; expires_at: string; scope: string },

): Promise<user_discord_token_row> {

  const { data, error } = await get_supabase()
    .from('user_discord_tokens')
    .upsert({
      account_id,
      ...patch,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'account_id' })
    .select()
    .single()

  if (error) throw error
  return data as user_discord_token_row

}

/**
 * @description delete the token row for an account — used when user revokes Discord access or on sign-out.
 * @param {string} account_id
 * @returns {Promise<void>}
 */
export async function user_discord_token_delete(account_id: string): Promise<void> {

  const { error } = await get_supabase()
    .from('user_discord_tokens')
    .delete()
    .eq('account_id', account_id)

  if (error) throw error

}
