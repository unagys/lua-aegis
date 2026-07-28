import { timingSafeEqual }              from 'crypto'
import { NextRequest }                  from 'next/server'
import { __key_length, __key_alphabet } from '@/lib/constants'
import { decrypt_secret }               from '@core/crypto/secret_cipher'
import { store_config_get }             from '@core/database/dal/store'
import { unused_insert_batch }          from '@core/database/dal/unused_keys'
import { user_redeem_key }              from '@core/database/dal/users'
import { plan_has_marketplace }         from '@/lib/plan_limits'
import * as account_registry            from '@core/database/dal/account_registry'
import { require_account_scope_permission,
         workspace_access_error }       from '@core/security/workspace_access'
import type { store_gateway_row }       from '@/models/db'
import type { workspace_permission }    from '@/models'

// - the storefront is a paid feature: only pro and above may sell. one helper answers that question so - \\
// - the owner API, the buyer-facing store, and the dashboard all agree on the same boundary.            - \\

/**
 * @description whether the account's plan may run a storefront. missing account row is treated as free.
 * @param {string} account_id
 * @returns {Promise<boolean>}
 */
export async function account_has_marketplace(account_id: string): Promise<boolean> {

  const plan = (await account_registry.registry_by_uuid(account_id).catch(() => null))?.plan ?? 'free'
  return plan_has_marketplace(plan)

}

/**
 * @description authorize an owner-side storefront request: account scope first, then the plan gate.
 *   throws workspace_access_error (402 UPGRADE_REQUIRED) when the account's plan lacks the marketplace.
 * @param {NextRequest} req
 * @param {workspace_permission} permission - scope permission the endpoint needs
 * @returns {Promise<string>} the owner account id
 */
export async function require_marketplace_owner(req: NextRequest, permission: workspace_permission): Promise<string> {

  const context = await require_account_scope_permission(req, permission)

  if (!(await account_has_marketplace(context.owner_id))) {
    throw new workspace_access_error(402, 'UPGRADE_REQUIRED', 'Marketplace is available on the Pro plan and above')
  }

  return context.owner_id

}

// - shared helpers for the storefront controllers (webhook + checkout + redeem). key generation, the      - \\
// - account-level config read, and the actual key mint live here so every path agrees.                     - \\

/**
 * @description generate a fresh 32-char mixed-case license key — same alphabet/length as keys_generate.
 * @returns {string}
 */
export function gen_key(): string {

  const arr = crypto.getRandomValues(new Uint8Array(__key_length))
  return Array.from(arr).map(b => __key_alphabet[b % __key_alphabet.length]).join('')

}

/**
 * @description generate an opaque, unguessable token (order_ref / claim_token). 32 hex chars.
 * @returns {string}
 */
export function new_token(): string {

  const arr = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('')

}

export interface store_config {
  enabled        : boolean
  require_discord: boolean
  tos_text       : string | null
  privacy_text   : string | null
  brand_name     : string | null
  brand_product  : string | null
  brand_logo_url : string | null
  brand_banner_url: string | null
  preview_token  : string | null
}

/**
 * @description resolve an account's storefront config (enabled / require_discord). returns a disabled
 *   default when the account has no store row yet.
 * @param {string} account_id
 * @returns {Promise<store_config>}
 */
export async function get_store_config(account_id: string): Promise<store_config> {

  const row = await store_config_get(account_id)
  if (!row) {
    return { enabled: false, require_discord: false, tos_text: null, privacy_text: null, brand_name: null, brand_product: null, brand_logo_url: null, brand_banner_url: null, preview_token: null }
  }

  return {
    enabled        : row.enabled === true,
    require_discord: row.require_discord === true,
    tos_text       : row.tos_text || null,
    privacy_text   : row.privacy_text || null,
    brand_name     : row.brand_name || null,
    brand_product  : row.brand_product || null,
    brand_logo_url : row.brand_logo_url || null,
    brand_banner_url: row.brand_banner_url || null,
    preview_token  : row.preview_token || null,
  }

}

// !!! PREVIEW (owner dry run) !!! \\

// - a test purchase mints a REAL key — a rehearsal that skipped the mint would prove nothing. the note - \\
// - is what lets the owner find and delete those keys afterwards.                                       - \\
const __test_note_suffix = ' [test]'

/**
 * @description build the key note for a minted key, tagging it when the order was a test purchase.
 * @param {string | null} label - the product label snapshotted on the order
 * @param {boolean} is_test
 * @returns {string}
 */
export function key_note_for(label: string | null, is_test: boolean): string {

  const base = label ?? ''
  return is_test ? `${base}${__test_note_suffix}` : base

}

// - the buyer page passes the token as a query param so the owner can just open the link; server-to- - \\
// - server callers may send the header instead.                                                       - \\
const __preview_param  = 'preview'
const __preview_header = 'x-store-preview'

/**
 * @description length-safe constant-time string compare for the preview token.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function __same_token(a: string, b: string): boolean {

  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  return ba.length === bb.length && timingSafeEqual(ba, bb)

}

/**
 * @description true when the request carries the account's preview token, which opens the storefront
 *   while store_config.enabled is still false. only the owner can produce that token.
 * @param {NextRequest} req
 * @param {store_config | null} cfg
 * @returns {boolean}
 */
export function is_preview_request(req: NextRequest, cfg: store_config | null): boolean {

  if (!cfg?.preview_token) return false
  const sent = req.nextUrl.searchParams.get(__preview_param) ?? req.headers.get(__preview_header) ?? ''
  if (!sent) return false
  return __same_token(sent, cfg.preview_token)

}

/**
 * @description resolve whether a public storefront request may proceed: a live store serves everyone, a
 *   closed one serves only a valid preview token. `preview` is what makes an order a test order.
 * @param {NextRequest} req
 * @param {string} account_id
 * @returns {Promise<{ cfg: store_config | null; open: boolean; preview: boolean }>}
 */
export async function resolve_store_access(req: NextRequest, account_id: string): Promise<{ cfg: store_config | null; open: boolean; preview: boolean }> {

  const cfg     = await get_store_config(account_id).catch(() => null)
  const preview = is_preview_request(req, cfg)

  // - a downgraded seller's shop front closes even while enabled. status/claim/webhook skip this helper - \\
  // - on purpose, so orders already paid for still mint and hand over their key.                         - \\
  const paid    = await account_has_marketplace(account_id)

  return { cfg, open: paid && !!cfg && (cfg.enabled || preview), preview }

}

/**
 * @description insert the minted key. discord path → a whitelisted users row (status no_hwid); otherwise
 *   an unclaimed unused_keys row that binds HWID on first execution.
 * @param {object} p - account_id, project_id, script_id, key, key_note, key_expire, discord_id?
 * @returns {Promise<void>}
 */
export async function insert_minted_key(p: {
  account_id: string
  project_id: string
  script_id : string
  key       : string
  key_note  : string
  key_expire: number | null
  discord_id: string | null
}): Promise<void> {

  if (p.discord_id) {
    await user_redeem_key({
      project_id: p.project_id,
      script_id : p.script_id,
      user_key  : p.key,
      discord_id: p.discord_id,
      key_note  : p.key_note,
      key_expire: p.key_expire,
    })
    return
  }

  await unused_insert_batch([{
    key       : p.key,
    project_id: p.project_id,
    script_id : p.script_id,
    key_note  : p.key_note,
    key_expire: p.key_expire,
    owner_id  : p.account_id,
  }])

}

/**
 * @description decrypt + parse a gateway row's stored credentials JSON. null when unset or undecryptable.
 * @param {store_gateway_row} row
 * @returns {Record<string, string> | null}
 */
export function read_gateway_creds(row: store_gateway_row): Record<string, string> | null {

  const dec = decrypt_secret(row.credentials)
  if (!dec) return null
  try { return JSON.parse(dec) as Record<string, string> }
  catch { return null }

}

// - a gateway row carrying ciphertext that no longer decrypts is NOT the same as one that was never - \\
// - connected: the first is a server misconfiguration (rotated / missing BOT_API_KEY_SECRET), the    - \\
// - second is an owner who has not finished setup. the storefront used to collapse both into         - \\
// - "Payment method unavailable", which hid a dead money path behind a buyer-facing message.         - \\
export type gateway_creds_state = 'unset' | 'unreadable' | 'ok'

/**
 * @description classify a gateway row's stored credentials so callers can tell a never-connected
 *   gateway apart from one whose ciphertext can no longer be decrypted.
 * @param {store_gateway_row | null | undefined} row
 * @returns {gateway_creds_state}
 */
export function gateway_creds_state(row: store_gateway_row | null | undefined): gateway_creds_state {

  if (!row || !row.credentials) return 'unset'
  return read_gateway_creds(row) ? 'ok' : 'unreadable'

}
