import { randomBytes }  from 'node:crypto'
import { get_supabase } from '@core/database/supabase'
import { sha256 }       from '@core/crypto/hash'

// - auth_email_tokens DAL (migration 108) — one-time verify / reset tickets. only the sha256 of the   - \\
// - raw token is persisted, so a DB leak never yields a usable link. single-use is enforced by an      - \\
// - atomic `update ... where used_at is null returning` (a concurrent second consume matches zero      - \\
// - rows → null). expiry is part of the WHERE so an expired token is simply never consumable.          - \\

export type auth_token_purpose = 'verify' | 'reset'

// - raw token entropy: 32 bytes (256-bit), base64url. unguessable. - \\
const __token_bytes = 32

/**
 * @description generate a URL-safe base64 random token.
 * @returns {string}
 */
function __gen_raw_token(): string {

  return randomBytes(__token_bytes).toString('base64url')

}

/**
 * @description mint a single-use token for an account. retires any prior UNUSED token of the same
 *   purpose first (so a previously-emailed link stops working once a fresh one is requested), stores
 *   ONLY the sha256 of the raw token, and returns the raw token to embed in the email link.
 * @param {string}             account_id
 * @param {auth_token_purpose} purpose
 * @param {number}             ttl_s - seconds until expiry (verify 86400, reset 3600)
 * @returns {Promise<string | null>} raw token, or null on DB error
 */
export async function issue_auth_token(account_id: string, purpose: auth_token_purpose, ttl_s: number): Promise<string | null> {

  const __raw  = __gen_raw_token()
  const __hash = await sha256(__raw)
  const __now  = new Date().toISOString()
  const __exp  = new Date(Date.now() + ttl_s * 1000).toISOString()

  // - retire older unused tokens of this purpose — shrinks the live-token surface to exactly one. - \\
  await get_supabase()
    .from('auth_email_tokens')
    .update({ used_at: __now })
    .eq('account_id', account_id)
    .eq('purpose', purpose)
    .is('used_at', null)

  const { error } = await get_supabase()
    .from('auth_email_tokens')
    .insert({ token_hash: __hash, account_id, purpose, expires_at: __exp })

  if (error) {
    console.log('[ - AUTH_TOKENS - ] issue failed:', error.message)
    return null
  }
  return __raw

}

/**
 * @description atomically consume a token: mark it used and return the bound account_id, but ONLY if
 *   it matches the purpose, is still unused, and is unexpired. `update ... where used_at is null` is
 *   race-safe — a second concurrent consume matches zero rows and returns null (strict single-use).
 * @param {string}             raw_token
 * @param {auth_token_purpose} purpose
 * @returns {Promise<string | null>} account_id, or null when invalid / expired / already used
 */
export async function consume_auth_token(raw_token: string, purpose: auth_token_purpose): Promise<string | null> {

  if (typeof raw_token !== 'string' || raw_token.length < 16 || raw_token.length > 128) return null

  const __hash    = await sha256(raw_token)
  const __now_iso = new Date().toISOString()

  const { data, error } = await get_supabase()
    .from('auth_email_tokens')
    .update({ used_at: __now_iso })
    .eq('token_hash', __hash)
    .eq('purpose', purpose)
    .is('used_at', null)
    .gt('expires_at', __now_iso)
    .select('account_id')
    .maybeSingle()

  if (error || !data) return null
  return (data as { account_id: string }).account_id

}

/**
 * @description delete consumed / expired tokens. best-effort housekeeping for a cron — the consume
 *   path already rejects them, so this only keeps the table from growing.
 * @returns {Promise<void>}
 */
export async function purge_stale_auth_tokens(): Promise<void> {

  const __now_iso = new Date().toISOString()
  await get_supabase()
    .from('auth_email_tokens')
    .delete()
    .or(`expires_at.lt.${__now_iso},used_at.not.is.null`)

}
