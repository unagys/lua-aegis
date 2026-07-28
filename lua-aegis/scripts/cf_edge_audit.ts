// - cloudflare edge contract audit. probes every public host/path pair through the cloudflare - \\
// - edge and asserts the observed status against the contract declared in __checks below.    - \\
// - needs no credentials: it only makes anonymous public requests, so it is safe to run from - \\
// - a laptop, from ci, or from the vps. run it before and after any deploy or cf rule change.- \\

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join }            from 'node:path'
import { fileURLToPath }            from 'node:url'

const __dir     = dirname(fileURLToPath(import.meta.url))
const __out_dir = join(__dir, 'reports', 'evidence')

const __timeout_ms = 25_000
const __slow_ms    = 3_000
const __probe_id   = 'cfaudit-probe-does-not-exist'

// - a cloudflare block or challenge sets cf-mitigated. the app never sets it, so its presence - \\
// - proves the request died at the edge instead of reaching next.js.                          - \\
const __cf_mitigated_header = 'cf-mitigated'

// - the middleware host guard answers with this exact plain-text body on a host/path mismatch.- \\
// - the app's own 404s use the v3 json envelope, so the body tells the two apart.             - \\
const __host_block_body = 'Not Found'

type check_kind = 'reach_app' | 'host_blocked' | 'public_ok'

type edge_check = {
  id      : string
  group   : string
  url     : string
  method  : string
  kind    : check_kind
  expect  : number[]
  why     : string
}

type check_result = {
  id          : string
  group       : string
  url         : string
  method      : string
  kind        : check_kind
  expect      : number[]
  why         : string
  status      : number
  ms          : number
  cf_ray      : string | null
  cf_mitigated: string | null
  content_type: string | null
  body_head   : string
  pass        : boolean
  reason      : string
}

// - the edge contract. every row states an intent, not just a status code, so a reviewer can  - \\
// - tell an intentional 404 (host guard doing its job) from an outage.                        - \\
const __checks: edge_check[] = [
  {
    id    : 'apex_root',
    group : 'public surface',
    url   : 'https://luaegis.net/',
    method: 'GET',
    kind  : 'public_ok',
    expect: [200],
    why   : 'marketing and dashboard shell must render at the apex',
  },
  {
    id    : 'www_root',
    group : 'public surface',
    url   : 'https://www.luaegis.net/',
    method: 'GET',
    kind  : 'public_ok',
    expect: [200, 301, 308],
    why   : 'www must resolve or redirect, never error',
  },
  {
    id    : 'docs_root',
    group : 'public surface',
    url   : 'https://docs.luaegis.net/',
    method: 'GET',
    kind  : 'public_ok',
    expect: [200, 301, 308],
    why   : 'docs host redirects to /docs',
  },
  {
    id    : 'sdk_surface',
    group : 'public surface',
    url   : 'https://sdk.luaegis.net/sdk/',
    method: 'GET',
    kind  : 'public_ok',
    expect: [200, 301, 308],
    why   : 'sdk host serves only /sdk/*',
  },

  // - node selection is the entry point of the whole loader auth flow. if /server/sync fails  - \\
  // - on any advertised node, loaders pinned to that node cannot start.                       - \\
  {
    id    : 'sync_sg1',
    group : 'auth nodes',
    url   : 'https://sg1-auth.luaegis.net/server/sync',
    method: 'GET',
    kind  : 'public_ok',
    expect: [200],
    why   : 'AUTH_NODES member must advertise the node list',
  },
  {
    id    : 'sync_us1',
    group : 'auth nodes',
    url   : 'https://us1-auth.luaegis.net/server/sync',
    method: 'GET',
    kind  : 'public_ok',
    expect: [200],
    why   : 'AUTH_NODES member must advertise the node list',
  },
  {
    id    : 'sync_eu1',
    group : 'auth nodes',
    url   : 'https://eu1-auth.luaegis.net/server/sync',
    method: 'GET',
    kind  : 'public_ok',
    expect: [200],
    why   : 'AUTH_NODES member must advertise the node list',
  },
  {
    id    : 'bootstrap_module_sg1',
    group : 'auth nodes',
    url   : 'https://sg1-auth.luaegis.net/scripts/v4/req/luaegisinit.luau',
    method: 'GET',
    kind  : 'public_ok',
    expect: [200],
    why   : 'loader re-fetches bootstrap modules from the resolved node',
  },
  // - sg2 has a proxied dns record but is absent from AUTH_NODES. a hostname that resolves    - \\
  // - must still answer: a 522 means the record outlived its origin and is a live 20s hang    - \\
  // - for any client or pinned loader that still reaches for it.                              - \\
  {
    id    : 'orphan_sg2',
    group : 'auth nodes',
    url   : 'https://sg2-auth.luaegis.net/server/sync',
    method: 'GET',
    kind  : 'public_ok',
    expect: [200],
    why   : 'dns record exists, so the host must resolve to a live origin or be deleted',
  },

  // - apex allowlist. these buyer-facing paths are same-origin xhr from apex pages, so they   - \\
  // - must clear the middleware host guard and reach the app.                                 - \\
  {
    id    : 'apex_keys_check',
    group : 'apex allowlist',
    url   : 'https://luaegis.net/api/v3/keys/check',
    method: 'POST',
    kind  : 'reach_app',
    expect: [200, 400, 401, 405, 422, 429],
    why   : 'sdk key pre-flight fallback on home_base',
  },
  {
    id    : 'apex_store_serve',
    group : 'apex allowlist',
    url   : `https://luaegis.net/api/v3/store/s/${__probe_id}`,
    method: 'GET',
    kind  : 'reach_app',
    expect: [200, 400, 401, 404, 422],
    why   : 'buyer storefront xhr is same-origin on the apex',
  },
  {
    id    : 'apex_store_claim',
    group : 'apex allowlist',
    url   : `https://luaegis.net/api/v3/store/claim/${__probe_id}`,
    method: 'GET',
    kind  : 'reach_app',
    expect: [200, 400, 401, 404, 422],
    why   : 'buyer claim xhr is same-origin on the apex',
  },
  {
    id    : 'apex_invites',
    group : 'apex allowlist',
    url   : `https://luaegis.net/api/v3/invites/${__probe_id}`,
    method: 'GET',
    kind  : 'reach_app',
    expect: [200, 400, 401, 404, 422],
    why   : 'invite-rewards xhr is same-origin on the apex invite pages',
  },

  // - the mirror of the allowlist: anything outside it must still be shut out at the apex.    - \\
  {
    id    : 'apex_denies_me',
    group : 'apex deny',
    url   : 'https://luaegis.net/api/v3/me',
    method: 'GET',
    kind  : 'host_blocked',
    expect: [404],
    why   : 'dashboard api must not be reachable on the apex host',
  },
  {
    id    : 'apex_denies_webhook',
    group : 'apex deny',
    url   : `https://luaegis.net/api/v3/store/s/${__probe_id}/webhook/stripe`,
    method: 'POST',
    kind  : 'host_blocked',
    expect: [404],
    why   : 'gateways must post to api.luaegis.net, never the apex',
  },

  // - payment webhooks are unauthenticated third-party posts. cloudflare must not challenge   - \\
  // - them: a challenge becomes a silent delivery failure and an unpaid-looking order.        - \\
  {
    id    : 'api_webhook_not_challenged',
    group : 'payment webhooks',
    url   : `https://api.luaegis.net/api/v3/store/s/${__probe_id}/webhook/stripe`,
    method: 'POST',
    kind  : 'reach_app',
    expect: [200, 400, 401, 403, 404, 422],
    why   : 'stripe, paypal, xendit and midtrans deliveries must reach the app unchallenged',
  },
  {
    id    : 'api_paypal_billing_webhook',
    group : 'payment webhooks',
    url   : 'https://api.luaegis.net/api/v3/billing/paypal/webhook',
    method: 'POST',
    kind  : 'reach_app',
    expect: [200, 400, 401, 403, 422],
    why   : 'platform billing webhook must reach the app unchallenged',
  },

  // - api host must serve the whole v3 surface. a host-guard 404 here means routing regressed.- \\
  {
    id    : 'api_serves_v3',
    group : 'api host',
    url   : 'https://api.luaegis.net/api/v3/me',
    method: 'GET',
    kind  : 'reach_app',
    expect: [200, 401],
    why   : 'api host owns /api/v3/*',
  },
]

/**
 * @description Decide whether an observed response satisfies the check's declared intent.
 * @param {edge_check} check - the contract row being evaluated
 * @param {object} obs - observed status, cf-mitigated header, body prefix and transport error
 * @returns {{ pass: boolean, reason: string }} verdict plus a human-readable reason
 */
export function classify(
  check: edge_check,
  obs  : { status: number, cf_mitigated: string | null, body_head: string, transport_err: string },
): { pass: boolean, reason: string } {

  if (obs.transport_err) return { pass: false, reason: `no response: ${obs.transport_err}` }

  // - 5xx is never part of any contract. 52x in particular means cloudflare could not reach   - \\
  // - the origin at all.                                                                      - \\
  if (obs.status >= 500) return { pass: false, reason: `origin unreachable or failing (${obs.status})` }

  if (obs.cf_mitigated) return { pass: false, reason: `cloudflare mitigated the request (${obs.cf_mitigated})` }

  const host_blocked = obs.status === 404 && obs.body_head.startsWith(__host_block_body)

  if (check.kind === 'reach_app' && host_blocked) {
    return { pass: false, reason: 'middleware host guard blocked it before the app ran' }
  }

  if (check.kind === 'host_blocked' && !host_blocked) {
    return { pass: false, reason: 'path is reachable on a host that must not serve it' }
  }

  if (!check.expect.includes(obs.status)) {
    return { pass: false, reason: `status ${obs.status} outside expected ${check.expect.join('/')}` }
  }

  return { pass: true, reason: 'ok' }
}

/**
 * @description Run one edge check and classify the response against its declared intent.
 * @param {edge_check} check - the contract row to probe
 * @returns {Promise<check_result>} the observed response plus a pass or fail verdict
 */
export async function run_check(check: edge_check): Promise<check_result> {

  const started = Date.now()

  let status        = 0
  let cf_ray        : string | null = null
  let cf_mitigated  : string | null = null
  let content_type  : string | null = null
  let body_head     = ''
  let transport_err = ''

  try {
    const res = await fetch(check.url, {
      method  : check.method,
      redirect: 'manual',
      headers : check.method === 'POST' ? { 'content-type': 'application/json' } : {},
      body    : check.method === 'POST' ? '{}' : undefined,
      signal  : AbortSignal.timeout(__timeout_ms),
    })

    status       = res.status
    cf_ray       = res.headers.get('cf-ray')
    cf_mitigated = res.headers.get(__cf_mitigated_header)
    content_type = res.headers.get('content-type')
    body_head    = (await res.text()).slice(0, 160).replace(/\s+/g, ' ').trim()
  }
  catch (err) {
    transport_err = err instanceof Error ? err.message : String(err)
  }

  const verdict = audit.classify(check, { status, cf_mitigated, body_head, transport_err })

  return {
    id          : check.id,
    group       : check.group,
    url         : check.url,
    method      : check.method,
    kind        : check.kind,
    expect      : check.expect,
    why         : check.why,
    status,
    ms          : Date.now() - started,
    cf_ray,
    cf_mitigated,
    content_type,
    body_head,
    pass        : verdict.pass,
    reason      : verdict.reason,
  }
}

/**
 * @description Probe the full edge contract, print a reviewable table and persist a snapshot.
 * @returns {Promise<number>} process exit code, 0 when every check passes
 */
export async function main(): Promise<number> {

  const started_at = new Date().toISOString()
  const results: check_result[] = []

  console.log(`[ - CF EDGE AUDIT - ] ${__checks.length} checks against the cloudflare edge`)

  for (const check of __checks) {
    const result = await audit.run_check(check)
    results.push(result)

    const mark = result.pass ? 'PASS' : 'FAIL'
    const slow = result.pass && result.ms > __slow_ms ? ' [slow]' : ''

    console.log(
      `${mark} ${result.group.padEnd(17)} ${result.id.padEnd(27)} ` +
      `${String(result.status).padEnd(4)} ${String(result.ms).padStart(6)}ms${slow}` +
      `${result.pass ? '' : `  <- ${result.reason}`}`,
    )
  }

  const failed = results.filter(r => !r.pass)

  mkdirSync(__out_dir, { recursive: true })

  const stamp = started_at.replace(/[:.]/g, '-')
  const file  = join(__out_dir, `cf_edge_audit_${stamp}.json`)

  writeFileSync(file, JSON.stringify({ started_at, total: results.length, failed: failed.length, results }, null, 2))

  console.log(`\n[ - CF EDGE AUDIT - ] ${results.length - failed.length}/${results.length} passed`)
  console.log(`[ - CF EDGE AUDIT - ] snapshot written to ${file}`)

  if (failed.length) {
    console.log(`\n[ - CF EDGE AUDIT - ] failing checks`)
    for (const f of failed) console.log(`  - ${f.id}: ${f.reason} (contract: ${f.why})`)
  }

  return failed.length ? 1 : 0
}

const audit = { classify, run_check, main }

// - explicit exit so a stray keep-alive handle can never hold the process open. - \\
audit.main()
  .then(code => process.exit(code))
  .catch(err => {
    console.error(`[ - CF EDGE AUDIT - ] crashed: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
