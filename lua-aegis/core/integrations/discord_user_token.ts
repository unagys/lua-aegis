import { user_discord_token_get,
         user_discord_token_upsert,
         user_discord_token_delete } from '@core/database/dal/user_discord_tokens'
import { encrypt_discord_token,
         decrypt_discord_token }     from '@core/security/discord_token_cipher'

// - Discord OAuth user token management: fetch valid token (auto-refresh kalau expired) for guild - \\
// - enumeration. consumer ga perlu tau soal refresh — panggil get_valid_token, dapet access_token   - \\
// - kalau masih valid atau refresh berhasil, null kalau revoked / butuh re-grant.                    - \\

const __discord_token_url  = 'https://discord.com/api/oauth2/token'
const __refresh_buffer_ms  = 5 * 60 * 1000   // - refresh 5 min sebelum expiry biar gak race condition - \\

const __discord_client_id     = process.env.DISCORD_CLIENT_ID     ?? ''
const __discord_client_secret = process.env.DISCORD_CLIENT_SECRET ?? ''

/**
 * @description fetch a valid Discord OAuth access_token for the account. auto-refreshes when expired
 *   or near expiry. returns null kalau ga ada token tersimpan (user belum grant) atau refresh fail
 *   (user revoked) — caller harus surface regrant flow ke user.
 * @param {string} account_id
 * @returns {Promise<{ access_token: string; scope: string } | null>}
 */
export async function get_valid_user_token(account_id: string): Promise<{ access_token: string; scope: string } | null> {

  const row = await user_discord_token_get(account_id).catch(() => null)
  if (!row) return null

  const expires_ms = new Date(row.expires_at).getTime()
  const now_ms     = Date.now()

  // - token masih valid + ga deket expiry → decrypt + return - \\
  if (expires_ms - now_ms > __refresh_buffer_ms) {
    const access = decrypt_discord_token(row.access_token_enc)
    if (!access) return null
    return { access_token: access, scope: row.scope }
  }

  // - butuh refresh - \\
  const refresh = decrypt_discord_token(row.refresh_token_enc)
  if (!refresh) return null

  try {
    const res = await fetch(__discord_token_url, {
      method : 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body   : new URLSearchParams({
        client_id    : __discord_client_id,
        client_secret: __discord_client_secret,
        grant_type   : 'refresh_token',
        refresh_token: refresh,
      }),
    })

    if (!res.ok) {
      // - refresh gagal — token revoked atau secret salah. drop row, force regrant. - \\
      await user_discord_token_delete(account_id).catch(() => {})
      return null
    }

    const data = await res.json() as {
      access_token : string
      refresh_token: string
      expires_in   : number
      scope        : string
    }

    const expires_at = new Date(Date.now() + data.expires_in * 1000).toISOString()
    await user_discord_token_upsert(account_id, {
      access_token_enc : encrypt_discord_token(data.access_token),
      refresh_token_enc: encrypt_discord_token(data.refresh_token),
      expires_at,
      scope            : data.scope,
    })

    return { access_token: data.access_token, scope: data.scope }

  } catch (e) {
    console.log('[ - DISCORD_USER_TOKEN - ] refresh error:', (e as Error).message)
    return null
  }

}

/**
 * @description revoke + clear the stored token for an account (e.g., on user-initiated disconnect).
 *   fire-and-forget Discord revoke call; we always clear local row regardless.
 * @param {string} account_id
 * @returns {Promise<void>}
 */
export async function clear_user_token(account_id: string): Promise<void> {

  const row = await user_discord_token_get(account_id).catch(() => null)
  if (row) {
    const access = decrypt_discord_token(row.access_token_enc)
    if (access) {
      // - best-effort revoke at Discord; ignore errors - \\
      fetch('https://discord.com/api/oauth2/token/revoke', {
        method : 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body   : new URLSearchParams({
          client_id    : __discord_client_id,
          client_secret: __discord_client_secret,
          token        : access,
        }),
      }).catch(() => {})
    }
  }
  await user_discord_token_delete(account_id).catch(() => {})

}
