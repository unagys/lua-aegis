import { NextRequest, NextResponse }      from 'next/server'
import { z }                              from 'zod'
import * as middleware                    from '@core/security/requestGuard'
import * as models                        from '@/models'
import * as env                           from '@/lib/env'
import { encrypt_secret }                 from '@core/crypto/secret_cipher'
import { new_token,
         read_gateway_creds,
         gateway_creds_state }            from '@/controller/v3/store/_store_common'
import { require_account_scope_permission } from '@core/security/workspace_access'
import { workspace_error_response }       from '@/controller/v3/workspaces/v3.workspace_helpers'
import { projects_by_owner,
         project_by_id }                  from '@core/database/dal/projects'
import { get_gateway, GATEWAY_IDS,
         is_gateway_id,
         effective_gateway_mode }         from '@/lib/gateways'
import { store_config_get,
         store_config_upsert,
         store_gateways_by_account,
         store_gateway_get,
         store_gateway_upsert,
         store_gateway_delete,
         store_products_by_account,
         store_product_get,
         store_product_create,
         store_product_update,
         store_product_delete,
         store_discounts_by_account,
         store_discount_create,
         store_discount_update,
         store_discount_delete }          from '@core/database/dal/store'
import type { store_gateway_id,
              store_gateway_row,
              store_gateway_mode }        from '@/models/db'

// - OWNER storefront management (cookie + CSRF via middleware; account-scope enforced here). config in    - \\
// - store_config; gateway creds (encrypted) in store_gateways; tiers in store_products; codes in           - \\
// - store_discounts. secrets are NEVER returned — only connected/enabled flags.                            - \\

function __store_url(account_id: string): string { return `${env.env.app_url.replace(/\/+$/, '')}/store/${account_id}` }
// - the preview link is the store link plus the token: one URL the owner can open, share with a - \\
// - teammate, or paste into a phone.                                                             - \\
function __preview_url(account_id: string, token: string): string { return `${__store_url(account_id)}?preview=${token}` }
// - webhooks are server-to-server: point them at the api host (apex host-routing 404s most /api/v3/*). - \\
function __webhook_url(account_id: string, gateway: string): string { return `${env.env.api_url.replace(/\/+$/, '')}/api/v3/store/s/${account_id}/webhook/${gateway}` }

/**
 * @description authorize the caller as the account owner (account-scope). throws on failure.
 * @param {NextRequest} req
 * @returns {Promise<string>}
 */
async function __authorize(req: NextRequest): Promise<string> {

  const context = await require_account_scope_permission(req, 'projects_manage')
  return context.owner_id

}

/**
 * @description confirm a project belongs to this account (tenant guard).
 * @param {string} project_id
 * @param {string} owner_id
 * @returns {Promise<boolean>}
 */
async function __project_owned(project_id: string, owner_id: string): Promise<boolean> {

  const project = await project_by_id(project_id, owner_id).catch(() => null)
  return !!project

}

// !!! GET config + gateways + scripts !!! \\

/**
 * @description GET /api/v3/store/manage — config, per-gateway connection status, the account's scripts.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_manage_get(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  const [config, gateways, projects] = await Promise.all([
    store_config_get(owner_id).catch(() => null),
    store_gateways_by_account(owner_id).catch(() => [] as store_gateway_row[]),
    projects_by_owner(owner_id).catch(() => []),
  ])

  const by_id = new Map(gateways.map(g => [g.gateway, g]))
  const gateway_view = GATEWAY_IDS.map(id => {
    const g   = get_gateway(id)!
    const row = by_id.get(id)
    // - "connected" used to mean "a ciphertext exists", which reported a healthy gateway even when the - \\
    // - blob could not be decrypted. surface the readable state so the owner is told to reconnect.     - \\
    const creds_state = gateway_creds_state(row)
    // - the stored mode is a label the owner picked; for key-prefixed gateways the credentials are the - \\
    // - truth. showing both lets the UI say "you saved this as Live but that's a test key".             - \\
    const stored_mode: store_gateway_mode = row?.mode ?? 'sandbox'
    const eff_mode                        = row ? effective_gateway_mode(id, read_gateway_creds(row), stored_mode) : stored_mode
    return {
      id,
      label         : g.label,
      fields        : g.required_fields,
      connected     : !!row?.credentials,
      creds_state,
      enabled       : row?.enabled === true,
      mode          : stored_mode,
      effective_mode: eff_mode,
      mode_mismatch : creds_state === 'ok' && eff_mode !== stored_mode,
      webhook_url   : __webhook_url(owner_id, id),
    }
  })

  // - tiers sell a project. script_count lets the UI warn about a project that cannot mint yet. - \\
  const project_view = projects.map(p => ({ id: p.id, name: p.name, script_count: (p.scripts ?? []).length }))

  // - a published store whose every usable payment method is sandbox takes buyers to a checkout that   - \\
  // - never moves real money. it stays a WARNING, not a block: a store can legitimately be live while   - \\
  // - the owner finishes a sandbox rehearsal on the side.                                               - \\
  const usable       = gateway_view.filter(g => g.enabled && g.creds_state === 'ok')
  const live_sandbox = config?.enabled === true && usable.length > 0 && usable.every(g => g.effective_mode === 'sandbox')

  return NextResponse.json(models.ok_response({
    enabled          : config?.enabled === true,
    require_discord  : config?.require_discord === true,
    tos_text         : config?.tos_text ?? '',
    privacy_text     : config?.privacy_text ?? '',
    brand_name       : config?.brand_name ?? '',
    brand_product    : config?.brand_product ?? '',
    brand_logo_url   : config?.brand_logo_url ?? null,
    brand_banner_url : config?.brand_banner_url ?? null,
    store_url        : __store_url(owner_id),
    preview_url      : config?.preview_token ? __preview_url(owner_id, config.preview_token) : null,
    live_with_sandbox: live_sandbox,
    gateways         : gateway_view,
    projects         : project_view,
  }))

}

// !!! PREVIEW LINK (test mode) !!! \\

/**
 * @description POST /api/v3/store/manage/preview — mint (or rotate) the owner's preview token. the link
 *   opens the storefront while "Store live" is still off, so the owner can walk the real checkout before
 *   any buyer can. every order placed through it is written as a test order.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_preview_post(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  const token = new_token() + new_token()
  try {
    await store_config_upsert(owner_id, { preview_token: token })
  } catch (e) {
    // - a database still missing 129_store_test_mode has nowhere to put the token. say so plainly    - \\
    // - instead of handing the owner a 500 they can't act on.                                         - \\
    console.log('[ - STORE PREVIEW - ] could not store preview token:', (e as Error).message)
    return NextResponse.json(models.err_response('Preview links are not available yet on this server', 'PREVIEW_UNAVAILABLE'), { status: 503 })
  }

  return NextResponse.json(models.ok_response({ preview_url: __preview_url(owner_id, token) }))

}

/**
 * @description DELETE /api/v3/store/manage/preview — revoke the preview link. anyone still holding the
 *   old URL falls back to whatever the store's public state is.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_preview_delete(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  await store_config_upsert(owner_id, { preview_token: null }).catch(() => null)

  return NextResponse.json(models.msg_response('Preview link revoked'))

}

// !!! PATCH config !!! \\

// - legal copy is stored and rendered as PLAIN TEXT. the cap keeps one row from ballooning the config - \\
// - table and bounds what the public /legal endpoint has to ship on every storefront load.            - \\
const __max_legal_chars = 20000
// - the painting has room for a short lockup, not a paragraph. - \\
const __max_brand_chars = 48

const __config_schema = z.object({
  enabled        : z.boolean().optional(),
  require_discord: z.boolean().optional(),
  tos_text       : z.string().max(__max_legal_chars).optional(),
  privacy_text   : z.string().max(__max_legal_chars).optional(),
  brand_name     : z.string().max(__max_brand_chars).optional(),
  brand_product  : z.string().max(__max_brand_chars).optional(),
})

/**
 * @description PATCH /api/v3/store/manage — toggle enabled / require_discord, or save the seller's own
 *   Terms / Privacy copy. an empty string clears a doc back to the platform-link fallback.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_config_patch(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400 })

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }
  const parsed = __config_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422 })

  // - trim, and treat an all-whitespace value as "cleared" so the storefront falls back to its default - \\
  // - (platform legal links / plain painting).                                                          - \\
  const patch: {
    enabled?: boolean; require_discord?: boolean
    tos_text?: string | null; privacy_text?: string | null
    brand_name?: string | null; brand_product?: string | null
  } = {}
  if (parsed.data.enabled         !== undefined) patch.enabled         = parsed.data.enabled
  if (parsed.data.require_discord !== undefined) patch.require_discord = parsed.data.require_discord
  if (parsed.data.tos_text        !== undefined) patch.tos_text        = parsed.data.tos_text.trim()      || null
  if (parsed.data.privacy_text    !== undefined) patch.privacy_text    = parsed.data.privacy_text.trim()  || null
  if (parsed.data.brand_name      !== undefined) patch.brand_name      = parsed.data.brand_name.trim()    || null
  if (parsed.data.brand_product   !== undefined) patch.brand_product   = parsed.data.brand_product.trim() || null

  const row = await store_config_upsert(owner_id, patch)
  return NextResponse.json(models.ok_response({
    enabled        : row.enabled,
    require_discord: row.require_discord,
    tos_text       : row.tos_text ?? '',
    privacy_text   : row.privacy_text ?? '',
    brand_name     : row.brand_name ?? '',
    brand_product  : row.brand_product ?? '',
  }))

}

// !!! gateway connect / update / disconnect !!! \\

const __gateway_schema = z.object({
  credentials: z.record(z.string(), z.string()).optional(),
  mode       : z.enum(['sandbox', 'live']).optional(),
  enabled    : z.boolean().optional(),
})

/**
 * @description PATCH /api/v3/store/manage/gateways/[gateway] — connect/update a gateway. credentials (if
 *   present) are validated against the gateway's required secret fields, then stored ENCRYPTED. never
 *   returned.
 * @param {NextRequest} req
 * @param {{ gateway: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_gateway_patch(req: NextRequest, params: { gateway: string }): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  if (!is_gateway_id(params.gateway)) return NextResponse.json(models.err_response('Unknown gateway', 'NOT_FOUND'), { status: 404 })
  const gw = get_gateway(params.gateway)!

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400 })

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }
  const parsed = __gateway_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422 })

  const existing = await store_gateway_get(owner_id, params.gateway as store_gateway_id).catch(() => null)
  const patch: { credentials?: string; mode?: 'sandbox' | 'live'; enabled?: boolean } = {}
  if (parsed.data.mode    !== undefined) patch.mode    = parsed.data.mode
  if (parsed.data.enabled !== undefined) patch.enabled = parsed.data.enabled

  const stored       = existing ? (read_gateway_creds(existing) ?? {}) : {}
  const mode         = patch.mode ?? existing?.mode ?? 'sandbox'
  const mode_changed = patch.mode !== undefined && patch.mode !== existing?.mode

  if (parsed.data.credentials || (mode_changed && existing?.credentials)) {
    // - partial edits keep untouched fields: merge onto the stored creds ("leave blank to keep"). - \\
    const merged: Record<string, string> = { ...stored }
    for (const [k, v] of Object.entries(parsed.data.credentials ?? {})) {
      if (v.trim() !== '') merged[k] = v.trim()
    }

    const missing = gw.required_fields.filter(f => f.secret && !merged[f.key]?.trim())
    if (missing.length) {
      return NextResponse.json(models.err_response(`Missing: ${missing.map(f => f.label).join(', ')}`, 'VALIDATION'), { status: 422 })
    }

    // - connect-time check with the gateway itself so broken keys never reach a buyer. - \\
    if (gw.validate_creds && !(await gw.validate_creds(merged, mode))) {
      return NextResponse.json(models.err_response(`${gw.label} rejected these credentials — double-check your keys and the Live mode toggle`, 'INVALID_CREDENTIALS'), { status: 422 })
    }

    // - fully automated webhook setup: register with the gateway and fold learned values (whsec / - \\
    // - webhook_id) into the stored creds. re-runs on mode switch (env-scoped webhooks).           - \\
    let final_creds = merged
    if (gw.register_webhook) {
      const reg = await gw.register_webhook(merged, mode, __webhook_url(owner_id, params.gateway))
      if (!reg.ok) {
        console.log('[ - STORE MANAGE - ] webhook register failed:', reg.error, '| gw:', params.gateway)
        return NextResponse.json(models.err_response(`Keys look valid but ${gw.label} webhook setup failed — try again in a moment`, 'WEBHOOK_SETUP_FAILED'), { status: 422 })
      }
      if (reg.creds_patch) final_creds = { ...merged, ...reg.creds_patch }
    }

    patch.credentials = encrypt_secret(JSON.stringify(final_creds))
  }

  const row = await store_gateway_upsert(owner_id, params.gateway as store_gateway_id, patch)
  return NextResponse.json(models.ok_response({ connected: !!row.credentials, enabled: row.enabled, mode: row.mode }))

}

/**
 * @description DELETE /api/v3/store/manage/gateways/[gateway] — disconnect a gateway.
 * @param {NextRequest} req
 * @param {{ gateway: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_gateway_delete(req: NextRequest, params: { gateway: string }): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  if (!is_gateway_id(params.gateway)) return NextResponse.json(models.err_response('Unknown gateway', 'NOT_FOUND'), { status: 404 })
  await store_gateway_delete(owner_id, params.gateway as store_gateway_id)
  return NextResponse.json(models.msg_response('Disconnected'))

}

// !!! products !!! \\

const __product_create = z.object({
  project_id   : z.string().uuid(),
  label        : z.string().min(1).max(80),
  duration_days: z.number().int().min(1).max(3650).nullable(),
  amount_cents : z.number().int().min(0).max(100_000_000),
  currency     : z.string().min(3).max(8),
  active       : z.boolean().default(true),
  sort_order   : z.number().int().min(0).max(9999).default(0),
})

const __product_update = __product_create.partial()

/**
 * @description GET /api/v3/store/manage/products — all tiers for the account.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_products_list(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  const products = await store_products_by_account(owner_id).catch(() => [])
  return NextResponse.json(models.ok_response({ products }))

}

/**
 * @description POST /api/v3/store/manage/products — create a tier.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_product_create(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400 })

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }
  const parsed = __product_create.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422 })

  if (!(await __project_owned(parsed.data.project_id, owner_id))) {
    return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404 })
  }

  // - script_id stays null: checkout resolves the project's first script at mint time. - \\
  const product = await store_product_create({ account_id: owner_id, ...parsed.data, script_id: null, currency: parsed.data.currency.toUpperCase() })
  return NextResponse.json(models.ok_response(product), { status: 201 })

}

/**
 * @description PATCH /api/v3/store/manage/products/[product_id] — edit a tier.
 * @param {NextRequest} req
 * @param {{ product_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_product_patch(req: NextRequest, params: { product_id: string }): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400 })

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }
  const parsed = __product_update.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422 })

  if (parsed.data.project_id && !(await __project_owned(parsed.data.project_id, owner_id))) {
    return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404 })
  }

  const __patch = parsed.data.currency ? { ...parsed.data, currency: parsed.data.currency.toUpperCase() } : parsed.data
  const updated = await store_product_update(params.product_id, owner_id, __patch)
  if (!updated) return NextResponse.json(models.err_response('Product not found', 'NOT_FOUND'), { status: 404 })
  return NextResponse.json(models.ok_response(updated))

}

/**
 * @description DELETE /api/v3/store/manage/products/[product_id] — remove a tier.
 * @param {NextRequest} req
 * @param {{ product_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_product_delete(req: NextRequest, params: { product_id: string }): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  const existing = await store_product_get(params.product_id, owner_id).catch(() => null)
  if (!existing) return NextResponse.json(models.err_response('Product not found', 'NOT_FOUND'), { status: 404 })

  await store_product_delete(params.product_id, owner_id)
  return NextResponse.json(models.msg_response('Product deleted'))

}

// !!! discounts !!! \\

// - percent codes cap at 100 (a >100 percent silently becomes a free key). - \\
const __percent_cap = (d: { kind?: string; amount?: number }): boolean =>
  d.kind !== 'percent' || d.amount === undefined || d.amount <= 100

const __discount_create = z.object({
  code           : z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, - and _ only'),
  kind           : z.enum(['free', 'percent', 'flat']),
  amount         : z.number().int().min(0).max(100_000_000).default(0),
  bonus_days     : z.number().int().min(0).max(3650).default(0),
  max_redemptions: z.number().int().min(1).max(1_000_000).nullable().default(null),
  expires_at     : z.number().int().min(0).nullable().default(null),
  active         : z.boolean().default(true),
}).refine(__percent_cap, { message: 'Percent must be 0-100', path: ['amount'] })

const __discount_update = z.object({
  code           : z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, - and _ only').optional(),
  kind           : z.enum(['free', 'percent', 'flat']).optional(),
  amount         : z.number().int().min(0).max(100_000_000).optional(),
  bonus_days     : z.number().int().min(0).max(3650).optional(),
  max_redemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
  expires_at     : z.number().int().min(0).nullable().optional(),
  active         : z.boolean().optional(),
}).refine(__percent_cap, { message: 'Percent must be 0-100', path: ['amount'] })

/**
 * @description GET /api/v3/store/manage/discounts — all promo codes.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_discounts_list(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  const discounts = await store_discounts_by_account(owner_id).catch(() => [])
  return NextResponse.json(models.ok_response({ discounts }))

}

/**
 * @description POST /api/v3/store/manage/discounts — create a promo code.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_discount_create(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400 })

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }
  const parsed = __discount_create.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422 })

  try {
    const discount = await store_discount_create({ account_id: owner_id, ...parsed.data })
    return NextResponse.json(models.ok_response(discount), { status: 201 })
  } catch (e) {
    if ((e as { code?: string }).code === '23505') return NextResponse.json(models.err_response('That code already exists', 'DUPLICATE'), { status: 409 })
    throw e
  }

}

/**
 * @description PATCH /api/v3/store/manage/discounts/[discount_id] — edit a promo code.
 * @param {NextRequest} req
 * @param {{ discount_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_discount_patch(req: NextRequest, params: { discount_id: string }): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400 })

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }
  const parsed = __discount_update.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422 })

  try {
    const updated = await store_discount_update(params.discount_id, owner_id, parsed.data)
    if (!updated) return NextResponse.json(models.err_response('Code not found', 'NOT_FOUND'), { status: 404 })
    return NextResponse.json(models.ok_response(updated))
  } catch (e) {
    if ((e as { code?: string }).code === '23505') return NextResponse.json(models.err_response('That code already exists', 'DUPLICATE'), { status: 409 })
    throw e
  }

}

/**
 * @description DELETE /api/v3/store/manage/discounts/[discount_id] — remove a promo code.
 * @param {NextRequest} req
 * @param {{ discount_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_discount_delete(req: NextRequest, params: { discount_id: string }): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = await __authorize(req) } catch (error) { return workspace_error_response(error) }

  await store_discount_delete(params.discount_id, owner_id)
  return NextResponse.json(models.msg_response('Code deleted'))

}
