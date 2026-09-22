import type { a7mc_entitlement } from '@core/database/dal/a7mc'

export type a7mc_account_profile_body = [1, string, string, string, string, string, string]

interface resolved_profile {
  username  ?: unknown
  avatar_url?: unknown
}

interface discord_identity {
  discord_id      : string
  discord_username: string | null
  discord_avatar  : string | null
}

type profile_resolver = (identity: discord_identity) => Promise<resolved_profile | null>

const __lease_s            = 90
const __profile_timeout_ms = 1_500
const __snowflake_max      = (1n << 64n) - 1n
const __unsafe_text        = /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u
const __avatar_sizes       = new Set(['16', '32', '64', '128', '256', '512', '1024', '2048', '4096'])

function entitlement_row(entitlement: a7mc_entitlement) {

  const __row = entitlement.source === 'users' && !entitlement.unused
    ? entitlement.user
    : entitlement.source === 'unused_keys' && !entitlement.user ? entitlement.unused : null
  if (!__row || __row.script_id !== entitlement.script.id || __row.project_id !== entitlement.project.id
    || entitlement.script.project_id !== entitlement.project.id) {
    throw new Error('invalid account profile entitlement')
  }
  return __row

}

function license_expiry(entitlement: a7mc_entitlement): number | null {

  const __expiry = entitlement_row(entitlement).key_expire
  if (__expiry === null) return null
  if (typeof __expiry !== 'number' || !Number.isSafeInteger(__expiry) || __expiry <= 0) {
    throw new Error('invalid account profile expiry')
  }
  return __expiry

}

function safe_text(value: unknown, max_bytes: number): string {

  return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= max_bytes && !__unsafe_text.test(value)
    ? value : ''

}

function discord_id(value: unknown): string {

  return typeof value === 'string' && /^[1-9][0-9]{16,19}$/.exec(value)?.[0] === value && BigInt(value) <= __snowflake_max
    ? value : ''

}

function safe_url(value: unknown): URL | null {

  const __value = safe_text(value, 2048)
  if (!__value) return null
  try {
    const __url = new URL(__value)
    return __url.protocol === 'https:' && !__url.username && !__url.password && !__url.port && !__url.hash
      && __url.href === __value ? __url : null
  } catch { return null }

}

function avatar_url(value: unknown, id: string): string {

  let __url = safe_url(value)
  if (!__url) return ''
  if (__url.hostname === 'assets.luaegis.net' && __url.pathname === '/_s/image') {
    const __params = __url.searchParams
    if (__params.size !== 3 || __params.getAll('url').length !== 1 || __params.get('q') !== '75'
      || !__avatar_sizes.has(__params.get('w') ?? '')) return ''
    __url = safe_url(__params.get('url'))
    if (!__url) return ''
  }
  if (__url.hostname !== 'cdn.discordapp.com' && __url.hostname !== 'media.discordapp.net') return ''
  const __avatar = new RegExp(`^/avatars/${id}/(?:a_)?[0-9a-f]{32}\\.(?:png|webp|gif|jpg|jpeg)$`)
  if (!__avatar.test(__url.pathname) && !/^\/embed\/avatars\/[0-5]\.png$/.test(__url.pathname)) return ''
  if (__url.search && (__url.searchParams.size !== 1 || !__avatar_sizes.has(__url.searchParams.get('size') ?? ''))) return ''
  return __url.href

}

function account_created_at(value: unknown): string {

  if (typeof value !== 'string') return ''
  const __match = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.\d{1,6})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/.exec(value)
  if (!__match || __match[0] !== value
    || Number(__match[3]) > new Date(Date.UTC(Number(__match[1]), Number(__match[2]), 0)).getUTCDate()) return ''
  const __seconds = Math.floor(Date.parse(value) / 1000)
  return Number.isSafeInteger(__seconds) && __seconds > 0 ? String(__seconds) : ''

}

async function resolve_profile(identity: discord_identity): Promise<resolved_profile | null> {

  const __discord = await import('@/controller/v3/discord/v3.discord_user.controller')
  return __discord.resolve_or_fetch_discord_profile(identity)

}

/**
 * @description normalize verified entitlement metadata for the signed profile tuple.
 * @param {a7mc_entitlement} entitlement freshly resolved scoped entitlement
 * @param {resolved_profile | null} profile optional Discord resolver result
 * @returns {a7mc_account_profile_body} profile with decimal timestamps and empty optional fields
 */
export function a7mc_normalize_account_profile(
  entitlement: a7mc_entitlement,
  profile   ?: resolved_profile | null,
): a7mc_account_profile_body {

  const __expiry = license_expiry(entitlement)
  const __user   = entitlement.source === 'users' ? entitlement.user : null
  const __id     = discord_id(__user?.discord_id)
  const __name   = __id ? safe_text(profile?.username, 128) || safe_text(__user?.discord_username, 128) : ''
  const __avatar = __id ? avatar_url(profile?.avatar_url, __id) || avatar_url(__user?.discord_avatar, __id) : ''
  return [1, __id, __name, '', __avatar, __expiry === null ? '' : String(__expiry), account_created_at(__user?.created_at)]

}

/**
 * @description resolve optional Discord metadata without delaying authentication beyond its budget.
 * @param {a7mc_entitlement} entitlement freshly resolved scoped entitlement
 * @param {profile_resolver} resolve optional resolver dependency
 * @returns {Promise<a7mc_account_profile_body>} signed-response metadata, with cached fallback
 */
export async function a7mc_account_profile(
  entitlement: a7mc_entitlement,
  resolve    : profile_resolver = resolve_profile,
): Promise<a7mc_account_profile_body> {

  const __cached = a7mc_normalize_account_profile(entitlement)
  if (!__cached[1] || (__cached[2] && __cached[4])) return __cached
  let __timer: ReturnType<typeof setTimeout> | undefined
  try {
    const __profile = await Promise.race([
      Promise.resolve().then(() => resolve({
        discord_id      : __cached[1],
        discord_username: null,
        discord_avatar  : __cached[4] || null,
      })).catch(() => null),
      new Promise<null>((done) => { __timer = setTimeout(() => done(null), __profile_timeout_ms) }),
    ])
    return a7mc_normalize_account_profile(entitlement, __profile)
  } finally {
    clearTimeout(__timer)
  }

}

/**
 * @description cap a fresh lease at the actual license expiry and reject missing or expired data.
 * @param {a7mc_entitlement} entitlement freshly resolved scoped entitlement
 * @param {number} now_s current Unix seconds
 * @returns {number} positive safe-integer Unix expiry at most 90 seconds away
 */
export function a7mc_lease_expiry(entitlement: a7mc_entitlement, now_s: number): number {

  if (!Number.isSafeInteger(now_s) || now_s <= 0 || !Number.isSafeInteger(now_s + __lease_s)) {
    throw new Error('invalid lease issue time')
  }
  const __expiry = license_expiry(entitlement)
  if (__expiry !== null && __expiry <= now_s) throw new Error('account license expired')
  return Math.min(now_s + __lease_s, __expiry ?? Number.MAX_SAFE_INTEGER)

}
