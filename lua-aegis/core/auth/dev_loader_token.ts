import { createHmac, timingSafeEqual } from 'node:crypto'
import { req_secret }                  from '@/lib/env'
import { __OPERATOR_DISCORD_ID }       from '@/lib/constants'

// - signed, short-lived token that gates the admin-only dev loader serve (/scripts/v4/req/luaegisdev.luau). - \\
// - the dev loader is fetched PRE-AUTH by game:HttpGet (no cookie / session), so a self-contained signed    - \\
// - token in the URL is the boundary: no / invalid / expired token ⇒ the route 404s. derived from           - \\
// - BOOTSTRAP_SECRET (no new env var) via the same digest style as bsdata-master-v1 in build_loader.ts.      - \\

export const DEV_TOKEN_TTL_MS = 60 * 60 * 1000   // - 1 hour - \\

const __LABEL = 'dev-loader-token-v2'

export interface dev_loader_token_scope {
  loader_version: number
  stage_id      : string
  sha256        : string
}

function __key(): Buffer {

  const __bs_secret = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  return createHmac('sha256', __bs_secret).update(__LABEL).digest()

}

function __sign(payload_b64: string): string {

  return createHmac('sha256', __key()).update(payload_b64).digest('hex')

}

/**
 * @description Mint a development-loader token bound to one immutable staged build identity.
 * @param {string} discord_id
 * @param {dev_loader_token_scope} scope
 * @returns {string} `<base64url(payload)>.<hmac_hex>`
 */
export function mint_dev_token(discord_id: string, scope: dev_loader_token_scope): string {

  const __payload     = JSON.stringify({
    d : discord_id,
    e : Date.now() + DEV_TOKEN_TTL_MS,
    lv: scope.loader_version,
    s : scope.stage_id,
    h : scope.sha256,
  })
  const __payload_b64 = Buffer.from(__payload, 'utf-8').toString('base64url')
  return `${__payload_b64}.${__sign(__payload_b64)}`

}

/**
 * @description Verify signature, expiry, operator identity, and the exact staged build scope.
 * @param {string | null | undefined} token
 * @param {dev_loader_token_scope} scope
 * @returns {{ ok: true; discord_id: string } | { ok: false }}
 */
export function verify_dev_token(
  token: string | null | undefined,
  scope: dev_loader_token_scope,
): { ok: true; discord_id: string } | { ok: false } {

  if (!token || typeof token !== 'string') return { ok: false }

  const __dot = token.indexOf('.')
  if (__dot <= 0) return { ok: false }

  const __payload_b64 = token.slice(0, __dot)
  const __sig         = token.slice(__dot + 1)

  // - constant-time signature compare (both hex strings, equal length on a genuine token). - \\
  const __expected = __sign(__payload_b64)
  if (__sig.length !== __expected.length) return { ok: false }
  let __equal = false
  try {
    __equal = timingSafeEqual(Buffer.from(__sig, 'utf-8'), Buffer.from(__expected, 'utf-8'))
  } catch {
    return { ok: false }
  }
  if (!__equal) return { ok: false }

  let __parsed: { d?: unknown; e?: unknown; lv?: unknown; s?: unknown; h?: unknown }
  try {
    __parsed = JSON.parse(Buffer.from(__payload_b64, 'base64url').toString('utf-8')) as {
      d ?: unknown
      e ?: unknown
      lv?: unknown
      s ?: unknown
      h ?: unknown
    }
  } catch {
    return { ok: false }
  }

  const __discord = typeof __parsed.d === 'string' ? __parsed.d : ''
  const __exp     = typeof __parsed.e === 'number' ? __parsed.e : 0
  const __version = typeof __parsed.lv === 'number' ? __parsed.lv : 0
  const __stage   = typeof __parsed.s === 'string' ? __parsed.s : ''
  const __sha256  = typeof __parsed.h === 'string' ? __parsed.h : ''
  if (Date.now() > __exp) return { ok: false }
  if (!__discord || __discord !== __OPERATOR_DISCORD_ID) return { ok: false }
  if (__version !== scope.loader_version || __stage !== scope.stage_id || __sha256 !== scope.sha256) {
    return { ok: false }
  }

  return { ok: true, discord_id: __discord }

}
