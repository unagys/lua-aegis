import { NextRequest, NextResponse }  from 'next/server'
import { z }                          from 'zod'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import * as audit                     from '@core/logger/audit'
import { __rl_api_public }            from '@/lib/constants'
import * as plan_enforcement          from '@core/security/plan_enforcement'
import * as env                       from '@/lib/env'
import { script_by_id,
         project_by_id }              from '@core/database/dal/projects'
import { read_visitor_discord }       from '@/controller/v3/rewards/v3.rewards_oauth.controller'
import { gen_key, new_token,
         resolve_store_access,
         insert_minted_key,
         key_note_for,
         read_gateway_creds,
         gateway_creds_state }        from '@/controller/v3/store/_store_common'
import { get_gateway, GATEWAY_IDS,
         is_gateway_id,
         effective_gateway_mode }     from '@/lib/gateways'
import { store_products_active_by_account,
         store_product_get,
         store_order_create_pending,
         store_order_complete_by_ref,
         store_order_set_external_ref,
         store_order_by_ref,
         store_order_by_claim_token,
         store_gateways_by_account,
         store_gateway_get,
         store_discount_by_code,
         store_discount_increment }   from '@core/database/dal/store'
import type { store_product_row,
              store_discount_row,
              store_gateway_id,
              store_gateway_mode }    from '@/models/db'

// - PUBLIC storefront endpoints (account-level, no cookie). availability → intent (native gateway) or     - \\
// - redeem (free code). WE build the charge with the owner's gateway creds, so percent/flat discounts      - \\
// - reduce the real amount. claim shows the minted key; status powers the post-payment return page.        - \\
// -                                                                                                        - \\
// - TEST MODE: a valid ?preview= token opens a store whose owner hasn't published it yet, and any order    - \\
// - born from a preview session or a sandbox gateway is written with is_test = true so it never counts as  - \\
// - revenue. the key still mints — that's the whole point of a rehearsal — but its note is labelled.        - \\

interface public_product { id: string; label: string; duration_days: number | null; amount_cents: number; currency: string }

function to_public(p: store_product_row): public_product {

  return { id: p.id, label: p.label, duration_days: p.duration_days, amount_cents: p.amount_cents, currency: p.currency }

}

function app_url(): string { return env.env.app_url.replace(/\/+$/, '') }
function claim_url_for(token: string): string { return `${app_url()}/store/claim/${token}` }
// - webhooks are server-to-server → api host (apex 404s most /api/v3/*). - \\
function webhook_url_for(account_id: string, gateway: string): string { return `${env.env.api_url.replace(/\/+$/, '')}/api/v3/store/s/${account_id}/webhook/${gateway}` }

/**
 * @description validate a discount code (exists, active, not expired, cap not reached).
 * @param {string} account_id
 * @param {string} code
 * @returns {Promise<store_discount_row | null>}
 */
async function __valid_discount(account_id: string, code: string): Promise<store_discount_row | null> {

  const d = await store_discount_by_code(account_id, code).catch(() => null)
  if (!d || !d.active) return null
  const now = Math.floor(Date.now() / 1000)
  if (d.expires_at != null && now > d.expires_at) return null
  if (d.max_redemptions != null && d.redeemed_count >= d.max_redemptions) return null
  return d

}

/**
 * @description apply a percent/flat discount to a base amount (minor units). free is handled elsewhere.
 * @param {number} base_cents
 * @param {store_discount_row | null} d
 * @returns {number}
 */
function __apply_discount(base_cents: number, d: store_discount_row | null): number {

  if (!d) return base_cents
  if (d.kind === 'percent') return Math.max(0, Math.round(base_cents * (100 - d.amount) / 100))
  if (d.kind === 'flat')    return Math.max(0, base_cents - d.amount)
  return base_cents

}

/**
 * @description resolve a product's project + the script to mint against (snapshotted onto the order).
 *   a product targets a PROJECT; script_id is an optional pin. without a pin we mint against the
 *   project's first script, mirroring the ad-reward issuer.
 * @param {store_product_row} product
 * @returns {Promise<{ script_id: string; project_id: string } | null>}
 */
async function __resolve_target(product: store_product_row): Promise<{ script_id: string; project_id: string } | null> {

  if (product.script_id) {
    const script = await script_by_id(product.script_id).catch(() => null)
    // - a pin that drifted to another project is ignored; fall through to the project's first script. - \\
    if (script && script.project_id === product.project_id) return { script_id: script.id, project_id: script.project_id }
  }

  const project = await project_by_id(product.project_id, product.account_id).catch(() => null)
  const script  = project?.scripts?.[0] ?? null
  if (!script) return null
  return { script_id: script.id, project_id: product.project_id }

}

/**
 * @description mint a key immediately + complete the order (free / 100%-off / promo paths). increments the
 *   discount if one was consumed. returns the claim url.
 * @param {object} p
 * @returns {Promise<string>} claim url
 */
async function __mint_now(p: {
  account_id: string; project_id: string; script_id: string; label: string
  duration_days: number | null; discord_id: string | null
  order_ref: string; product_id: string; discount: store_discount_row | null; source: 'checkout' | 'promo'
  is_test: boolean
}): Promise<{ key: string; claim_url: string }> {

  const base_days   = p.duration_days == null ? null : p.duration_days + (p.discount?.bonus_days ?? 0)
  const key         = gen_key()
  const claim_token = new_token() + new_token()

  // - order row FIRST so the claim link always resolves; then the key; then complete. - \\
  await store_order_create_pending({
    account_id: p.account_id, product_id: p.product_id, discount_id: p.discount?.id ?? null, gateway: null,
    script_id: p.script_id, project_id: p.project_id, duration_days: base_days, label: p.label,
    order_ref: p.order_ref, buyer_discord_id: p.discord_id, amount_cents: 0, currency: null, source: p.source,
    is_test: p.is_test,
  })

  await insert_minted_key({
    account_id: p.account_id,
    project_id: p.project_id,
    script_id : p.script_id,
    key,
    key_note  : key_note_for(p.label, p.is_test),
    key_expire: base_days ? Math.floor(Date.now() / 1000) + base_days * 86400 : null,
    discord_id: p.discord_id,
  })

  await store_order_complete_by_ref(p.account_id, p.order_ref, { minted_key: key, claim_token, amount_cents: 0, currency: null })

  return { key, claim_url: claim_url_for(claim_token) }

}

// !!! availability !!! \\

/**
 * @description GET /api/v3/store/s/[account_uuid]/availability — storefront bootstrap: enabled, discord,
 *   capacity, tiers (with real prices), and the enabled gateways buyers can pay with. a valid preview
 *   token opens an unpublished store for the owner's dry run.
 * @param {NextRequest} req
 * @param {{ account_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_availability(req: NextRequest, params: { account_uuid: string }): Promise<NextResponse> {

  const account_id = params.account_uuid
  const ip         = middleware.get_client_ip(req)
  const rl         = rate_limit.check_rate_limit(`store_avail:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })

  const { cfg, open, preview } = await resolve_store_access(req, account_id)
  if (!cfg || !open) {
    return NextResponse.json(models.ok_response({ enabled: false, require_discord: false, available: false, products: [], gateways: [], preview: false }))
  }

  const [products, capacity, identity, gateways] = await Promise.all([
    store_products_active_by_account(account_id).catch(() => [] as store_product_row[]),
    plan_enforcement.keys_capacity(account_id, 1).catch(() => ({ allowed: false, current: 0, cap: 0 })),
    read_visitor_discord(req).catch(() => null),
    store_gateways_by_account(account_id).catch(() => []),
  ])

  // - the buyer sees WHICH method is in sandbox, so a test-mode banner can name it instead of shouting - \\
  // - about the whole store. mode comes from the credentials where the gateway encodes it.             - \\
  const enabled_gateways = gateways
    .filter(g => g.enabled && !!g.credentials && is_gateway_id(g.gateway))
    .map(g => ({
      id        : g.gateway,
      label     : get_gateway(g.gateway)!.label,
      currencies: get_gateway(g.gateway)!.currencies ?? null,
      mode      : effective_gateway_mode(g.gateway, read_gateway_creds(g), g.mode),
    }))

  return NextResponse.json(models.ok_response({
    enabled        : true,
    require_discord: cfg.require_discord,
    available      : capacity.allowed,
    products       : products.map(to_public),
    gateways       : enabled_gateways,
    discord        : { connected: !!identity, username: identity?.username ?? null },
    preview,
  }))

}

// !!! shell (branding + legal) !!! \\

const __empty_shell = { brand: { name: null, product: null, logo_url: null }, legal: { tos: null, privacy: null } }

/**
 * @description GET /api/v3/store/s/[account_uuid]/shell — everything the storefront CHROME needs: the
 *   seller's hub branding for the painting, and their own Terms / Privacy copy. nulls mean "fall back"
 *   (plain painting, platform /terms + /privacy-policy links). the legal copy is PLAIN TEXT and is never
 *   rendered as markup, so a seller can't inject links or HTML onto a checkout page.
 * @param {NextRequest} req
 * @param {{ account_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_shell(req: NextRequest, params: { account_uuid: string }): Promise<NextResponse> {

  const account_id = params.account_uuid
  const ip         = middleware.get_client_ip(req)
  const rl         = rate_limit.check_rate_limit(`store_shell:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })

  const { cfg, open } = await resolve_store_access(req, account_id)
  // - a closed store leaks nothing: same shape, all null. - \\
  if (!cfg || !open) return NextResponse.json(models.ok_response(__empty_shell))

  return NextResponse.json(models.ok_response({
    brand: { name: cfg.brand_name, product: cfg.brand_product, logo_url: cfg.brand_logo_url, banner_url: cfg.brand_banner_url },
    legal: { tos : cfg.tos_text,   privacy: cfg.privacy_text },
  }))

}

// !!! discount check !!! \\

const __code_schema = z.object({ code: z.string().min(1).max(64) })

/**
 * @description POST /api/v3/store/s/[account_uuid]/discount — validate a code (no consume) so the client
 *   can route free codes to redeem and paid codes to the checkout.
 * @param {NextRequest} req
 * @param {{ account_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_discount_check(req: NextRequest, params: { account_uuid: string }): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`store_disc:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }
  const parsed = __code_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response('Enter a code', 'VALIDATION'), { status: 422 })

  // - same gate as the rest of the shop front, otherwise a closed store still answers "is this code real?" - \\
  const { open } = await resolve_store_access(req, params.account_uuid)
  if (!open) return NextResponse.json(models.err_response('Store unavailable', 'STORE_DISABLED'), { status: 400 })

  const d = await __valid_discount(params.account_uuid, parsed.data.code)
  if (!d) return NextResponse.json(models.err_response('Invalid or expired code', 'INVALID_CODE'), { status: 404 })

  return NextResponse.json(models.ok_response({ kind: d.kind, amount: d.amount, bonus_days: d.bonus_days }))

}

// !!! intent (native gateway) !!! \\

const __intent_schema = z.object({
  product_id: z.string().uuid(),
  gateway   : z.string().min(1).max(24),
  code      : z.string().min(1).max(64).optional(),
})

/**
 * @description POST /api/v3/store/s/[account_uuid]/intent — build a hosted checkout with the owner's chosen
 *   gateway creds and hand back the redirect URL. pre-checks capacity + Discord; applies percent/flat
 *   discount to the real amount. a 100%-off / zero total mints immediately instead.
 * @param {NextRequest} req
 * @param {{ account_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_intent(req: NextRequest, params: { account_uuid: string }): Promise<NextResponse> {

  const account_id = params.account_uuid
  const ip         = middleware.get_client_ip(req)
  const rl         = rate_limit.check_rate_limit(`store_intent:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs       = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }
  const parsed = __intent_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })

  if (!is_gateway_id(parsed.data.gateway)) return NextResponse.json(models.err_response('Unknown gateway', 'NOT_FOUND'), { status: 404, headers: hdrs })
  const gateway_id = parsed.data.gateway as store_gateway_id

  const { cfg, open, preview } = await resolve_store_access(req, account_id)
  if (!cfg || !open) return NextResponse.json(models.err_response('Store unavailable', 'STORE_DISABLED'), { status: 400, headers: hdrs })

  const gw_row = await store_gateway_get(account_id, gateway_id).catch(() => null)
  const creds  = gw_row && gw_row.enabled ? read_gateway_creds(gw_row) : null
  if (!creds) {
    // - stored ciphertext that will not decrypt is a server fault, not a setup gap. keep the buyer   - \\
    // - message generic but make the two cases distinguishable in logs and in the response code.     - \\
    const state = gateway_creds_state(gw_row)
    if (state === 'unreadable') {
      console.log('[ - STORE CHECKOUT - ] gateway credentials failed to decrypt | gw:', gateway_id, '| account:', account_id)
      return NextResponse.json(models.err_response('Payment method unavailable', 'GATEWAY_CREDENTIALS_UNREADABLE'), { status: 503, headers: hdrs })
    }
    return NextResponse.json(models.err_response('Payment method unavailable', 'GATEWAY_UNAVAILABLE'), { status: 400, headers: hdrs })
  }

  // - a purchase is a TEST when the owner is rehearsing a closed store, or when the money would land in - \\
  // - a sandbox account. either way it must not be counted as revenue.                                   - \\
  const gw_mode: store_gateway_mode = effective_gateway_mode(gateway_id, creds, gw_row!.mode)
  const is_test                     = preview || gw_mode === 'sandbox'

  const product = await store_product_get(parsed.data.product_id, account_id).catch(() => null)
  if (!product || !product.active) return NextResponse.json(models.err_response('Product unavailable', 'NOT_FOUND'), { status: 404, headers: hdrs })

  // - gateway ↔ currency compatibility (e.g. Midtrans is IDR-only). - \\
  const gw_currencies = get_gateway(gateway_id)!.currencies
  if (gw_currencies && !gw_currencies.includes(product.currency.toUpperCase())) {
    return NextResponse.json(models.err_response(`${get_gateway(gateway_id)!.label} doesn't support ${product.currency.toUpperCase()} — pick another payment method`, 'GATEWAY_CURRENCY'), { status: 409, headers: hdrs })
  }

  const target = await __resolve_target(product)
  if (!target) return NextResponse.json(models.err_response('Product project has no script to deliver', 'PRODUCT_GONE'), { status: 422, headers: hdrs })

  const capacity = await plan_enforcement.keys_capacity(account_id, 1).catch(() => ({ allowed: false, current: 0, cap: 0 }))
  if (!capacity.allowed) return NextResponse.json(models.err_response('Temporarily unavailable, try again later', 'CAPACITY_FULL'), { status: 409, headers: hdrs })

  let buyer_discord_id: string | null = null
  if (cfg.require_discord) {
    const identity = await read_visitor_discord(req).catch(() => null)
    if (!identity) return NextResponse.json(models.err_response('Connect your Discord account first', 'DISCORD_REQUIRED'), { status: 401, headers: hdrs })
    buyer_discord_id = identity.discord_id
  }

  let discount: store_discount_row | null = null
  if (parsed.data.code) {
    const d = await __valid_discount(account_id, parsed.data.code)
    if (!d)                return NextResponse.json(models.err_response('Invalid or expired code', 'INVALID_CODE'), { status: 404, headers: hdrs })
    if (d.kind === 'free') return NextResponse.json(models.err_response('This is a free code — redeem it instead', 'FREE_CODE'), { status: 409, headers: hdrs })
    discount = d
  }

  const order_ref = new_token() + new_token()
  const amount    = __apply_discount(product.amount_cents, discount)

  // - zero total (100% off / free-after-flat): mint now, no gateway hop. capacity first so a full - \\
  // - store never burns a limited code.                                                            - \\
  if (amount <= 0) {
    const consume = await plan_enforcement.try_consume_keys(account_id, 1).catch(() => ({ allowed: false, cap: 0 }))
    if (!consume.allowed) return NextResponse.json(models.err_response('Temporarily unavailable, try again later', 'CAPACITY_FULL'), { status: 409, headers: hdrs })
    if (discount) {
      const claimed = await store_discount_increment(discount.id, discount.redeemed_count)
      if (!claimed) {
        await plan_enforcement.release_keys(account_id, 1)
        return NextResponse.json(models.err_response('Code just ran out, try again', 'CODE_EXHAUSTED'), { status: 409, headers: hdrs })
      }
    }
    try {
      const { claim_url } = await __mint_now({ account_id, project_id: target.project_id, script_id: target.script_id, label: product.label, duration_days: product.duration_days, discord_id: cfg.require_discord ? buyer_discord_id : null, order_ref, product_id: product.id, discount, source: 'checkout', is_test })
      return NextResponse.json(models.ok_response({ redirect_url: claim_url, minted: true, test: is_test }), { headers: hdrs })
    } catch {
      await plan_enforcement.release_keys(account_id, 1)
      return NextResponse.json(models.err_response('Failed to issue key', 'INTERNAL'), { status: 500, headers: hdrs })
    }
  }

  // - the order row is the webhook's anchor — if it can't be written, do NOT send the buyer to pay. - \\
  try {
    await store_order_create_pending({
      account_id, product_id: product.id, discount_id: discount?.id ?? null, gateway: gateway_id,
      script_id: target.script_id, project_id: target.project_id,
      duration_days: product.duration_days == null ? null : product.duration_days + (discount?.bonus_days ?? 0),
      label: product.label, order_ref, buyer_discord_id, amount_cents: amount, currency: product.currency, source: 'checkout',
      is_test,
    })
  } catch (e) {
    console.log('[ - STORE INTENT - ] order insert failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Could not start checkout — try again', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  try {
    // - the API host follows the CREDENTIALS, not the label: a sandbox key sent to a production host - \\
    // - just 401s, which the owner would read as "our checkout is broken".                            - \\
    const { redirect_url, external_ref } = await get_gateway(gateway_id)!.create_checkout(creds, gw_mode, {
      order_ref, amount_cents: amount, currency: product.currency, label: product.label,
      return_url : `${app_url()}/store/${account_id}/return?ref=${order_ref}`,
      cancel_url : `${app_url()}/store/${account_id}`,
      webhook_url: webhook_url_for(account_id, gateway_id),
      buyer_ip   : ip,
    })
    await store_order_set_external_ref(account_id, order_ref, external_ref).catch(() => {})
    return NextResponse.json(models.ok_response({ redirect_url, test: is_test }), { headers: hdrs })
  } catch (e) {
    console.log('[ - STORE INTENT - ] gateway create failed:', (e as Error).message, '| gw:', gateway_id)
    return NextResponse.json(models.err_response('Could not start checkout — try another method', 'GATEWAY_ERROR'), { status: 502, headers: hdrs })
  }

}

// !!! redeem (free code) !!! \\

const __redeem_schema = z.object({ product_id: z.string().uuid(), code: z.string().min(1).max(64) })

/**
 * @description POST /api/v3/store/s/[account_uuid]/redeem — redeem a FREE code: mint immediately.
 * @param {NextRequest} req
 * @param {{ account_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_redeem(req: NextRequest, params: { account_uuid: string }): Promise<NextResponse> {

  const account_id = params.account_uuid
  const ip         = middleware.get_client_ip(req)
  const rl         = rate_limit.check_rate_limit(`store_redeem:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs       = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }
  const parsed = __redeem_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })

  const { cfg, open, preview } = await resolve_store_access(req, account_id)
  if (!cfg || !open) return NextResponse.json(models.err_response('Store unavailable', 'STORE_DISABLED'), { status: 400, headers: hdrs })

  const discount = await __valid_discount(account_id, parsed.data.code)
  if (!discount || discount.kind !== 'free') return NextResponse.json(models.err_response('Invalid or expired code', 'INVALID_CODE'), { status: 404, headers: hdrs })

  const product = await store_product_get(parsed.data.product_id, account_id).catch(() => null)
  if (!product || !product.active) return NextResponse.json(models.err_response('Product unavailable', 'NOT_FOUND'), { status: 404, headers: hdrs })

  const target = await __resolve_target(product)
  if (!target) return NextResponse.json(models.err_response('Product project has no script to deliver', 'PRODUCT_GONE'), { status: 422, headers: hdrs })

  let buyer_discord_id: string | null = null
  if (cfg.require_discord) {
    const identity = await read_visitor_discord(req).catch(() => null)
    if (!identity) return NextResponse.json(models.err_response('Connect your Discord account first', 'DISCORD_REQUIRED'), { status: 401, headers: hdrs })
    buyer_discord_id = identity.discord_id
  }

  // - capacity first so a full store never burns a limited code. - \\
  const consume = await plan_enforcement.try_consume_keys(account_id, 1).catch(() => ({ allowed: false, cap: 0 }))
  if (!consume.allowed) return NextResponse.json(models.err_response('Temporarily unavailable, try again later', 'CAPACITY_FULL'), { status: 409, headers: hdrs })

  const claimed = await store_discount_increment(discount.id, discount.redeemed_count)
  if (!claimed) {
    await plan_enforcement.release_keys(account_id, 1)
    return NextResponse.json(models.err_response('Code just ran out, try again', 'CODE_EXHAUSTED'), { status: 409, headers: hdrs })
  }

  try {
    const { key, claim_url } = await __mint_now({ account_id, project_id: target.project_id, script_id: target.script_id, label: product.label, duration_days: product.duration_days, discord_id: cfg.require_discord ? buyer_discord_id : null, order_ref: new_token() + new_token(), product_id: product.id, discount, source: 'promo', is_test: preview })
    audit.audit_log({ event: 'store.sale', metadata: { account_id, source: 'promo', code: discount.code, is_test: preview } })
    return NextResponse.json(models.ok_response({ key, claim_url, status: 'completed', test: preview }), { headers: hdrs })
  } catch (e) {
    await plan_enforcement.release_keys(account_id, 1)
    console.log('[ - STORE REDEEM - ] mint failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to issue key', 'INTERNAL'), { status: 500, headers: hdrs })
  }

}

// !!! status (return-page polling) !!! \\

const __status_schema = z.object({ order_ref: z.string().min(8).max(128) })

/**
 * @description POST /api/v3/store/s/[account_uuid]/status — poll an order's status for the return page.
 *   returns the claim url once the webhook has completed it.
 * @param {NextRequest} req
 * @param {{ account_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_status(req: NextRequest, params: { account_uuid: string }): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`store_status:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })

  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }
  const parsed = __status_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response('Bad request', 'VALIDATION'), { status: 422 })

  const order = await store_order_by_ref(params.account_uuid, parsed.data.order_ref).catch(() => null)
  if (!order) return NextResponse.json(models.err_response('Not found', 'NOT_FOUND'), { status: 404 })

  return NextResponse.json(models.ok_response({
    status   : order.status,
    claim_url: order.status === 'completed' && order.claim_token ? claim_url_for(order.claim_token) : null,
    test     : order.is_test === true,
  }))

}

// !!! claim !!! \\

/**
 * @description GET /api/v3/store/claim/[claim_token] — public claim lookup. token is the auth.
 * @param {NextRequest} req
 * @param {{ claim_token: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_claim(req: NextRequest, params: { claim_token: string }): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`store_claim:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })

  const order = await store_order_by_claim_token(params.claim_token).catch(() => null)
  if (!order || order.status !== 'completed' || !order.minted_key) {
    return NextResponse.json(models.err_response('Claim not found', 'NOT_FOUND'), { status: 404 })
  }

  return NextResponse.json(models.ok_response({ key: order.minted_key, status: order.status, test: order.is_test === true }))

}

// - re-export so the account list stays discoverable to future callers. - \\
export { GATEWAY_IDS }
