import { NextRequest, NextResponse }  from 'next/server'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import * as audit                     from '@core/logger/audit'
import * as env                       from '@/lib/env'
import { __rl_api_public }            from '@/lib/constants'
import * as plan_enforcement          from '@core/security/plan_enforcement'
import * as users_dal                 from '@core/database/dal/users'
import * as sessions_dal              from '@core/database/dal/sessions'
import * as active_session_policy     from '@core/security/active_session_policy'
import * as active_session_terminal   from '@core/security/active_session_terminal'
import { unused_delete }              from '@core/database/dal/unused_keys'
import { gen_key, new_token,
         insert_minted_key,
         key_note_for,
         read_gateway_creds }         from '@/controller/v3/store/_store_common'
import { get_gateway, is_gateway_id,
         effective_gateway_mode }     from '@/lib/gateways'
import { store_gateway_get,
         store_order_by_ref,
         store_order_complete_by_ref,
         store_order_mark_capacity_by_ref,
         store_order_refund_by_ref,
         store_order_fail_by_ref,
         store_revoke_minted_key,
         store_discount_get,
         store_discount_increment }   from '@core/database/dal/store'
import type { store_gateway_id }      from '@/models/db'

// - POST /api/v3/store/s/[account_uuid]/webhook/[gateway] — the owner's chosen gateway calls this after a - \\
// - payment (or refund). the gateway module verifies its own signature (raw body = auth), then reports    - \\
// - paid/refunded for an order_ref. paid → mint one key (idempotent). refunded → revoke it.               - \\

function claim_url_for(token: string): string { return `${env.env.app_url.replace(/\/+$/, '')}/store/claim/${token}` }

/**
 * @description best-effort +1 on a discount's redeemed_count (paid native discount, on completion).
 * @param {string} account_id
 * @param {string | null} discount_id
 * @returns {Promise<void>}
 */
async function __consume_discount(account_id: string, discount_id: string | null): Promise<void> {

  if (!discount_id) return
  const d = await store_discount_get(discount_id, account_id).catch(() => null)
  if (d) await store_discount_increment(d.id, d.redeemed_count).catch(() => {})

}

/**
 * @description handle a per-gateway store webhook.
 * @param {NextRequest} req
 * @param {{ account_uuid: string; gateway: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_webhook(req: NextRequest, params: { account_uuid: string; gateway: string }): Promise<NextResponse> {

  const account_id = params.account_uuid
  const ip         = middleware.get_client_ip(req)
  const rl         = rate_limit.check_rate_limit(`store_webhook:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })

  if (!is_gateway_id(params.gateway)) return NextResponse.json(models.err_response('Unknown gateway', 'NOT_FOUND'), { status: 404 })
  const gateway = get_gateway(params.gateway)!
  const gw_id   = params.gateway as store_gateway_id

  const gw_row = await store_gateway_get(account_id, gw_id).catch(() => null)
  const creds  = gw_row ? read_gateway_creds(gw_row) : null
  if (!creds) return NextResponse.json(models.err_response('Gateway not configured', 'STORE_UNCONFIGURED'), { status: 400 })

  // - verify against the environment the CREDENTIALS belong to, so a mislabelled connection still - \\
  // - checks its signature against the right host.                                                 - \\
  const gw_mode = effective_gateway_mode(gw_id, creds, gw_row!.mode)

  const raw = await req.text().catch(() => '')

  let verdict: { ok: boolean; result?: { order_ref: string; external_ref: string | null; status: 'paid' | 'refunded' | 'failed' | 'other'; amount_cents?: number | null; currency?: string | null; ack?: unknown } }
  try { verdict = await gateway.verify_webhook(creds, gw_mode, raw, req.headers) }
  catch (e) { console.log('[ - STORE WEBHOOK - ] verify threw:', (e as Error).message, '| gw:', gw_id); return NextResponse.json(models.err_response('Webhook error', 'INTERNAL'), { status: 400 }) }

  if (!verdict.ok) {
    console.log('[ - STORE WEBHOOK - ] signature verification failed | account:', account_id, '| gw:', gw_id)
    return NextResponse.json(models.err_response('Invalid signature', 'INVALID_SIGNATURE'), { status: 400 })
  }

  // - endpoint-validation handshake (e.g. Tebex validation.webhook): echo the gateway's ack body verbatim. - \\
  if (verdict.result?.ack !== undefined) {
    return NextResponse.json(verdict.result.ack)
  }

  const result = verdict.result
  if (!result || !result.order_ref || result.status === 'other') {
    return NextResponse.json(models.msg_response('ok'))
  }

  const order = await store_order_by_ref(account_id, result.order_ref).catch(() => null)
  if (!order) return NextResponse.json(models.msg_response('ok'))   // - ack unknown orders so the gateway stops retrying - \\

  // !!! REFUND !!! \\
  if (result.status === 'refunded') {
    let refunded: Awaited<ReturnType<typeof store_order_refund_by_ref>>
    try {
      refunded = await store_order_refund_by_ref(account_id, order.order_ref)
    } catch (error) {
      console.log('[ - STORE WEBHOOK - ] refund transition failed | ref:', order.order_ref, '| error:', (error as Error).message)
      return NextResponse.json(models.err_response('Refund revocation failed', 'INTERNAL'), { status: 500 })
    }

    if (refunded) {
      const refunded_order = refunded
      const minted_key     = refunded.minted_key
      if (!minted_key) return NextResponse.json(models.msg_response('ok'))
      const project_id = refunded_order.project_id
      if (!project_id) {
        console.log('[ - STORE WEBHOOK - ] refunded order missing project target | ref:', order.order_ref)
        return NextResponse.json(models.err_response('Refund revocation failed', 'INTERNAL'), { status: 500 })
      }

      let targets: Awaited<ReturnType<typeof sessions_dal.sessions_policy_targets_by_user>> | null = null
      if (active_session_policy.get_active_session_policy_mode() === 'on') {
        const claimed = await users_dal.user_by_key(project_id, minted_key).catch(error => {
          console.log('[ - STORE WEBHOOK - ] refund target lookup failed | ref:', order.order_ref, '| error:', (error as Error).message)
          return null
        })
        if (claimed) {
          targets = await sessions_dal.sessions_policy_targets_by_user(claimed.id, project_id).catch(error => {
            console.log('[ - STORE WEBHOOK - ] refund terminal snapshot failed | ref:', order.order_ref, '| error:', (error as Error).message)
            return null
          })
        }
      }

      let revocation: Awaited<ReturnType<typeof store_revoke_minted_key>>
      try {
        revocation = await store_revoke_minted_key(minted_key, project_id)
      } catch (error) {
        console.log('[ - STORE WEBHOOK - ] refund fence failed | ref:', order.order_ref, '| error:', (error as Error).message)
        return NextResponse.json(models.err_response('Refund revocation failed', 'INTERNAL'), { status: 500 })
      }

      if (targets && revocation.claimed_deleted) {
        await active_session_terminal.dispatch_active_session_terminal({
          project_id,
          policy    : active_session_policy.administrative_active_session_policy('user_missing'),
          targets,
        }).catch(error => {
          console.log('[ - STORE WEBHOOK - ] refund terminal delivery failed | ref:', order.order_ref, '| error:', (error as Error).message)
          audit.audit_log({
            event   : 'anomaly.detected',
            metadata: {
              result    : 'store_refund_terminal_delivery_failed',
              project_id,
              order_ref : order.order_ref,
            },
          })
        })
      }

      if (revocation.claimed_deleted || revocation.unused_deleted) {
        await plan_enforcement.release_keys(account_id, 1)
      }
      console.log('[ - STORE WEBHOOK - ] refunded + revoked key | ref:', order.order_ref)
    }
    return NextResponse.json(models.msg_response('ok'))
  }

  // !!! FAILED (declined / expired / cancelled) !!! \\
  // - flip a still-open order to a clear terminal state so the owner's Sales log isn't a wall of stuck  - \\
  // - 'pending' rows. never touches a completed / refunded order (the guard is in the DAL). - \\
  if (result.status === 'failed') {
    await store_order_fail_by_ref(account_id, order.order_ref).catch(() => {})
    console.log('[ - STORE WEBHOOK - ] order failed | ref:', order.order_ref, '| gw:', gw_id)
    return NextResponse.json(models.msg_response('ok'))
  }

  // !!! PAID !!! \\

  // - idempotent replay - \\
  if (order.status === 'completed' && order.minted_key) {
    return NextResponse.json(models.ok_response({ key: order.minted_key, claim_url: order.claim_token ? claim_url_for(order.claim_token) : null, status: 'completed' }))
  }

  if (!order.script_id || !order.project_id) {
    return NextResponse.json(models.err_response('Order missing product target', 'PRODUCT_GONE'), { status: 422 })
  }

  // - defense in depth: the paid amount + currency (when the gateway reports them) must match the order. - \\
  if (result.amount_cents != null && order.amount_cents != null && result.amount_cents !== order.amount_cents) {
    console.log('[ - STORE WEBHOOK - ] amount mismatch | ref:', order.order_ref, '| got:', result.amount_cents, '| want:', order.amount_cents)
    return NextResponse.json(models.msg_response('ok'))
  }
  if (result.currency && order.currency && result.currency.toUpperCase() !== order.currency.toUpperCase()) {
    console.log('[ - STORE WEBHOOK - ] currency mismatch | ref:', order.order_ref, '| got:', result.currency, '| want:', order.currency)
    return NextResponse.json(models.msg_response('ok'))
  }

  const consume = await plan_enforcement.try_consume_keys(account_id, 1).catch(() => ({ allowed: false, cap: 0 }))
  if (!consume.allowed) {
    await store_order_mark_capacity_by_ref(account_id, order.order_ref).catch(() => {})
    console.log('[ - STORE WEBHOOK - ] plan cap full, parked | ref:', order.order_ref)
    return NextResponse.json(models.ok_response({ key: null, status: 'pending_capacity' }))
  }

  const key         = gen_key()
  const claim_token = new_token() + new_token()
  const via_discord = !!order.buyer_discord_id
  // - the order was tagged at checkout time; a sandbox callback can't retroactively turn a paid order - \\
  // - into a real one, and a real order can't be downgraded by a stray sandbox delivery.               - \\
  const is_test     = order.is_test === true

  try {
    await insert_minted_key({
      account_id,
      project_id: order.project_id,
      script_id : order.script_id,
      key,
      key_note  : key_note_for(order.label, is_test),
      key_expire: order.duration_days ? Math.floor(Date.now() / 1000) + order.duration_days * 86400 : null,
      discord_id: via_discord ? order.buyer_discord_id : null,
    })
  } catch (e) {
    await plan_enforcement.release_keys(account_id, 1)
    console.log('[ - STORE WEBHOOK - ] mint failed:', (e as Error).message, '| ref:', order.order_ref)
    return NextResponse.json(models.err_response('Failed to issue key', 'INTERNAL'), { status: 500 })
  }

  const completed = await store_order_complete_by_ref(account_id, order.order_ref, {
    minted_key : key,
    claim_token,
    amount_cents: result.amount_cents ?? order.amount_cents,
    currency    : result.currency ?? order.currency,
  })

  if (!completed) {
    await plan_enforcement.release_keys(account_id, 1)
    if (!via_discord) await unused_delete(key).catch(() => {})
    const winner = await store_order_by_ref(account_id, order.order_ref).catch(() => null)
    if (winner?.status === 'completed' && winner.minted_key) {
      return NextResponse.json(models.ok_response({ key: winner.minted_key, claim_url: winner.claim_token ? claim_url_for(winner.claim_token) : null, status: 'completed' }))
    }
    return NextResponse.json(models.msg_response('ok'))
  }

  await __consume_discount(account_id, order.discount_id)
  audit.audit_log({ event: 'store.sale', metadata: { account_id, order_ref: order.order_ref, gateway: gw_id, via_discord, is_test } })

  return NextResponse.json(models.ok_response({ key, claim_url: claim_url_for(claim_token), status: 'completed', test: is_test }))

}
