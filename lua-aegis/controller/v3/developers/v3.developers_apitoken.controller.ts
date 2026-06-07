import { NextRequest, NextResponse } from 'next/server'
import * as jose                    from 'jose'
import { z }                        from 'zod'
import * as models                  from '@/models'
import * as env                     from '@/lib/env'
import * as rate_limit              from '@core/security/rateLimit'
import * as audit                   from '@core/logger/audit'
import * as accounts                from '@core/database/dal/accounts'
import { plan_has_api }             from '@/lib/plan_limits'
import { get_supabase }             from '@core/database/supabase'

// !!! DB-BACKED STORE !!! \\
// - replaces the previous in-memory Map. server restarts no longer silently wipe every user's      - \\
// - tokens (CRITICAL audit finding). table layout in migration 044_developer_api_tokens.sql.        - \\

// - hard cap on the number of ACTIVE (non-revoked) tokens an account can hold. enforced at mint    - \\
// - time so a single account can't grow the developer_api_tokens table unbounded. revoked rows are  - \\
// - kept for audit and do NOT count against the cap, so a user can always cycle (revoke → mint).    - \\
// - paired with the per-account mint rate-limit below, this bounds the active table footprint.      - \\
const __max_tokens_per_user = 15

type token_access = 'admin' | 'update_script' | 'read_only' | 'delete'

interface stored_token_row {
  id         : string
  user_id    : string
  name       : string
  prefix     : string
  hash       : string        // - sha-256 hex of raw token; raw is never persisted - \\
  access     : token_access[]
  allowlist  : string[]
  created_at : string
  revoked    : boolean
}

// !!! HELPERS !!! \\

/**
 * @description resolve user_id from __atmc__sess__ JWT cookie
 * @param {NextRequest} req
 * @returns {Promise<string | null>}
 */
async function get_user_id(req: NextRequest): Promise<string | null> {

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) return null
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    return (payload.sub as string) ?? null
  } catch {
    return null
  }

}

/**
 * @description compute sha-256 hex of a string using Web Crypto
 * @param {string} input
 * @returns {Promise<string>}
 */
async function sha256(input: string): Promise<string> {

  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')

}

// !!! SCHEMAS !!! \\

const __post_schema = z.object({
  name     : z.string().min(1).max(64),
  access   : z.array(z.enum(['admin', 'update_script', 'read_only', 'delete'])).min(1),
  allowlist: z.array(z.string()).default([]),
})

const __patch_schema = z.object({
  id     : z.string().uuid(),
  name   : z.string().min(1).max(64).optional(),
  access : z.array(z.enum(['admin', 'update_script', 'read_only', 'delete'])).min(1).optional(),
  revoked: z.boolean().optional(),
})

/**
 * @description GET /api/v3/developers/apitoken — list all api tokens for the authenticated user
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { tokens } | 401
 */
export async function handle_developers_apitoken_get(req: NextRequest): Promise<NextResponse> {

  const user_id = await get_user_id(req)
  if (!user_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
  }

  const { data, error } = await get_supabase()
    .from('developer_api_tokens')
    .select('id, name, prefix, access, allowlist, created_at')
    .eq('user_id',  user_id)
    .eq('revoked',  false)
    .order('created_at', { ascending: false })

  if (error) {
    console.log('[ - APITOKEN_GET - ] db error:', error.message)
    return NextResponse.json(models.err_response('Internal error', 'INTERNAL'), { status: 500 })
  }

  return NextResponse.json(models.ok_response({ tokens: data ?? [] }))

}

/**
 * @description POST /api/v3/developers/apitoken — generate a new bearer token.
 *   rate-limited per-account (10 / 15min) so a single user can't mass-mint. raw token is shown
 *   exactly once in the response and never stored — only the sha-256 hash lands in the DB.
 * @param {NextRequest} req
 * @returns {NextResponse} 201 { token, id, prefix } | 400 | 401 | 429
 */
export async function handle_developers_apitoken_post(req: NextRequest): Promise<NextResponse> {

  const user_id = await get_user_id(req)
  if (!user_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
  }

  // - plan gate: REST API access (developer tokens) is Pro+. block minting on free/starter so the   - \\
  // - paywall is enforced at creation, not just at use time. the apiKeyAuth gate re-checks on every   - \\
  // - call so a later downgrade also stops existing tokens.                                           - \\
  const __acct = await accounts.account_by_id(user_id)
  if (!__acct || !plan_has_api(__acct.plan)) {
    return NextResponse.json(
      models.err_response('REST API access requires the Pro plan or higher — upgrade at /pricing', 'API_ACCESS_REQUIRED'),
      { status: 403 },
    )
  }

  // - per-account mint rate-limit: 10 tokens per 15 minutes. discourages hot-loop abuse without   - \\
  // - blocking legitimate "I lost my token, generate again" recovery flows.                        - \\
  const __rl = rate_limit.check_rate_limit(
    rate_limit.rl_key_credential('apitoken_mint', user_id),
    15 * 60 * 1000,
    10,
  )
  if (!__rl.allowed) {
    audit.audit_log({
      event   : 'auth.failure',
      metadata: { reason: 'apitoken_mint_rate_limit', user_id },
    })
    return NextResponse.json(models.err_response('Rate limit exceeded — try again later', 'RATE_LIMIT'), { status: 429 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 })
  }

  const parsed = __post_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      models.err_response(parsed.error.errors[0]?.message ?? 'Validation error', 'BAD_REQUEST'),
      { status: 400 },
    )
  }

  const { name, access, allowlist } = parsed.data

  // - per-account hard cap. count only non-revoked rows so revoked tokens (kept for audit) don't  - \\
  // - block legitimate cycling. head:true skips returning row data, so the query is a single COUNT  - \\
  // - hitting the (user_id, revoked) index. small race window if two POSTs interleave — acceptable   - \\
  // - because the rate-limit above caps mint frequency and the goal is anti-bloat, not exact 15.      - \\
  const { count, error: __count_error } = await get_supabase()
    .from('developer_api_tokens')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', user_id)
    .eq('revoked', false)

  if (__count_error) {
    console.log('[ - APITOKEN_POST - ] count query failed:', __count_error.message)
    return NextResponse.json(models.err_response('Internal error', 'INTERNAL'), { status: 500 })
  }

  if ((count ?? 0) >= __max_tokens_per_user) {
    audit.audit_log({
      event   : 'auth.failure',
      metadata: { reason: 'apitoken_per_user_limit', user_id, count, max: __max_tokens_per_user },
    })
    return NextResponse.json(
      models.err_response(
        `You have reached the ${__max_tokens_per_user}-token limit. Revoke an existing token before creating a new one.`,
        'TOKEN_LIMIT',
      ),
      { status: 409 },
    )
  }

  // - token format: pure 64-char hex (no prefix). detection at the apiKeyAuth.ts gate is now      - \\
  // - length-based: 32 hex = login_key (accounts.api_key), 64 hex = developer_api_tokens. dropping - \\
  // - the lae_ prefix removes the wire-shape ambiguity at the cost of needing a fresh re-mint for  - \\
  // - any previously-issued lae_* tokens (acceptable: feature was orphan-stored, no real callers). - \\
  const token  = Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map(b => b.toString(16).padStart(2, '0')).join('')
  const prefix = `${token.slice(0, 8)}…`
  const hash   = await sha256(token)

  const { data, error } = await get_supabase()
    .from('developer_api_tokens')
    .insert({
      user_id,
      name,
      prefix,
      hash,
      access,
      allowlist,
      revoked: false,
    })
    .select('id, created_at')
    .single()

  if (error || !data) {
    console.log('[ - APITOKEN_POST - ] db insert failed:', error?.message)
    return NextResponse.json(models.err_response('Failed to create token', 'INTERNAL'), { status: 500 })
  }

  audit.audit_log({
    event   : 'key.generate',
    metadata: { kind: 'apitoken', user_id, token_id: data.id, name, access },
  })

  return NextResponse.json(
    models.ok_response({ token, id: data.id, prefix, name, access, created_at: data.created_at }),
    { status: 201 },
  )

}

/**
 * @description PATCH /api/v3/developers/apitoken — update name/access or revoke a token by id
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { id } | 400 | 401 | 404
 */
export async function handle_developers_apitoken_patch(req: NextRequest): Promise<NextResponse> {

  const user_id = await get_user_id(req)
  if (!user_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 })
  }

  const parsed = __patch_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      models.err_response(parsed.error.errors[0]?.message ?? 'Validation error', 'BAD_REQUEST'),
      { status: 400 },
    )
  }

  const { id, name, access, revoked } = parsed.data

  const __update: Record<string, unknown> = {}
  if (name    !== undefined) __update.name    = name
  if (access  !== undefined) __update.access  = access
  if (revoked !== undefined) __update.revoked = revoked

  if (Object.keys(__update).length === 0) {
    return NextResponse.json(models.ok_response({ id }))
  }

  // - tenant filter: update by both id AND user_id so a forged token id can't mutate someone     - \\
  // - else's row even if it slipped past schema validation. .select().single() returns 0 rows on - \\
  // - no match, which we treat as 404 to keep enumeration noisy.                                   - \\
  const { data, error } = await get_supabase()
    .from('developer_api_tokens')
    .update(__update)
    .eq('id',      id)
    .eq('user_id', user_id)
    .select('id')
    .maybeSingle()

  if (error) {
    console.log('[ - APITOKEN_PATCH - ] db error:', error.message)
    return NextResponse.json(models.err_response('Internal error', 'INTERNAL'), { status: 500 })
  }
  if (!data) {
    return NextResponse.json(models.err_response('Token not found', 'NOT_FOUND'), { status: 404 })
  }

  return NextResponse.json(models.ok_response({ id }))

}

/**
 * @description verify a Bearer token from an inbound request against the DB. used by apiKeyAuth.ts
 *   for `Authorization: Bearer <token>` routes. token must be exactly 64 lowercase-hex chars (no
 *   prefix); legacy lae_* tokens no longer match (auto-invalidate). hash lookup is a single indexed
 *   query, no enumeration risk because the stored value is a one-way sha-256.
 * @param {string} bearer - raw bearer string, expected shape /^[0-9a-f]{64}$/i
 * @returns {Promise<stored_token_row | null>}
 */
export async function verify_apitoken(bearer: string): Promise<stored_token_row | null> {

  if (!/^[0-9a-f]{64}$/i.test(bearer)) return null
  const __hash = await sha256(bearer.toLowerCase())

  const { data, error } = await get_supabase()
    .from('developer_api_tokens')
    .select('*')
    .eq('hash',    __hash)
    .eq('revoked', false)
    .maybeSingle()

  if (error || !data) return null
  return data as stored_token_row

}

// - slim resolution returned to apiKeyAuth: only the fields it needs to enforce scopes + ip      - \\
// - allowlist + load the owning account. avoids leaking the full DB row shape to call sites.     - \\
export interface apitoken_resolution {
  account_id: string
  access    : token_access[]
  allowlist : string[]
}

/**
 * @description verify a 64-hex Bearer token and return owning account_id + scopes + IP allowlist.
 *   used by apiKeyAuth.ts to (1) load account, (2) enforce per-token scopes against the request
 *   method/path, and (3) enforce IP allowlist against the resolved client IP. returns null on
 *   missing / revoked / shape mismatch.
 * @param {string} token - raw bearer (64 hex chars)
 * @returns {Promise<apitoken_resolution | null>}
 */
export async function resolve_apitoken(token: string): Promise<apitoken_resolution | null> {

  const row = await verify_apitoken(token)
  if (!row) return null
  return { account_id: row.user_id, access: row.access, allowlist: row.allowlist ?? [] }

}
