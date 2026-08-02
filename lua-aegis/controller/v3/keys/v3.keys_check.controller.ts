import { NextRequest, NextResponse } from 'next/server'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as models                   from '@/models'
import * as hash                     from '@core/crypto/hash'
import * as users_dal                from '@core/database/dal/users'
import * as unused_keys              from '@core/database/dal/unused_keys'
import * as projects                 from '@core/database/dal/projects'
import { retry_read }                from '@core/database/retry_read'
import { sdk_verify }                from '@core/security/sdk_hash'
import { mint_sdk_loader_handoff }   from '@core/auth/sdk_loader_handoff'
import { __rl_key_check,
         __rl_execute_script,
         __rl_execute_key,
         __key_pattern }             from '@/lib/constants'
import * as env                      from '@/lib/env'

// - SDK key-check (Luarmor-style). a READ-ONLY pre-flight: the public library.lua calls this so a   - \\
// - script can show a friendly message ("key expired", "wrong HWID", …) BEFORE running the protected - \\
// - loader, instead of being kicked. it is NOT the security boundary — the loader's own whitelist     - \\
// - still gates execution — so this never claims a key, binds HWID, or increments executions.          - \\
// -                                                                                                     - \\
// - shape mirrors Luarmor: data = { code, message, data? }. code is one of:                             - \\
// -   KEY_VALID | KEY_INCORRECT | KEY_HWID_LOCKED | KEY_EXPIRED | KEY_BANNED                             - \\
// - always HTTP 200 (except rate-limit/internal) so game:HttpGet doesn't throw on a non-2xx.            - \\

// - REQUEST_FAILED is the transient/retryable signal — a lookup hiccup (supabase/PG blip), NOT a    - \\
// - verdict about the key. the SDK consumer branches on KEY_VALID only, so a transient never reads as - \\
// - a wrong/expired key. matches the SDK library's own REQUEST_FAILED vocabulary.                     - \\
type check_code = 'KEY_VALID' | 'KEY_INCORRECT' | 'KEY_HWID_LOCKED' | 'KEY_EXPIRED' | 'KEY_BANNED' | 'KEY_FROZEN' | 'REQUEST_FAILED'

interface check_status {
  code            : check_code
  message         : string
  loader_handoff ?: string
  data            ?: {
    auth_expire     : number          // - unix s; 0 = permanent. script does data.auth_expire - os.time() - \\
    total_executions: number
    note            : string | null   // - key_note (e.g. 'Ad Reward') - \\
    hwid_locked     : boolean
  }
}

// - lookups can leak existence via latency; flatten every path to this floor (matches key_resolver). - \\
const __min_latency_ms = 30

// - transient-read retry now lives in @core/database/retry_read (shared with key_resolver). a genuine - \\
// - miss returns null (no throw) so it never retries; only a persistent failure bubbles up → caught     - \\
// - below and surfaced as the retryable REQUEST_FAILED.                                                  - \\

/**
 * @description GET /api/v3/keys/check?script_id=<uuid>&key=<32>&hwid=<raw> — read-only key status
 *   for the public SDK library. never mutates (no claim / no HWID bind / no exec increment).
 * @param {NextRequest} req
 * @returns {NextResponse} 200 ok_response<check_status> | 429 | 500
 */
export async function handle_keys_check(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(rate_limit.rl_key_ip('key_check', ip), __rl_key_check.window_ms, __rl_key_check.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_key_check.max, rl.remaining, rl.reset_ms)
  hdrs['Cache-Control'] = 'private, no-store'
  hdrs.Pragma          = 'no-cache'

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - secondary buckets gate enumeration / brute force that bypasses the per-IP bucket via rotating - \\
  // - IPs. only bump when the input has the right shape — invalid-shape requests are KEY_INCORRECT   - \\
  // - regardless and shouldn't count against a real script_id/key bucket.                             - \\
  const __sp        = req.nextUrl.searchParams
  const __script_id = (__sp.get('script_id') ?? '').trim()
  const __key       = (__sp.get('key')       ?? '').trim()

  if (/^[0-9a-f-]{36}$/i.test(__script_id)) {
    const __scr_rl = rate_limit.check_rate_limit(rate_limit.rl_key_script('key_check', __script_id), __rl_execute_script.window_ms, __rl_execute_script.max)
    if (!__scr_rl.allowed) {
      return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
    }
  }
  if (__key_pattern.test(__key)) {
    const __key_rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('key_check', __key), __rl_execute_key.window_ms, __rl_execute_key.max)
    if (!__key_rl.allowed) {
      return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
    }
  }

  const __floor   = new Promise<void>(r => setTimeout(r, __min_latency_ms))

  // - a thrown lookup = transient infra failure (supabase/PG hiccup), never a "key doesn't exist".    - \\
  // - surface it as a retryable REQUEST_FAILED so a valid key is NEVER reported wrong/expired just     - \\
  // - because a DB read blipped. still HTTP 200 so game:HttpGet doesn't throw.                          - \\
  let __status: check_status
  try {
    __status = await resolve_status(req)
  } catch (e) {
    console.log(`[ - KEYS_CHECK - ] transient lookup failure: ${(e as Error).message}`)
    __status = { code: 'REQUEST_FAILED', message: 'Auth check temporarily unavailable. Please try again.' }
  }
  await __floor

  return NextResponse.json(models.ok_response(__status), { status: 200, headers: hdrs })

}

/**
 * @description core read-only resolution → a check_status. uniform KEY_INCORRECT for any "not a real
 *   key for this script" case so callers can't enumerate valid keys/scripts.
 * @param {NextRequest} req
 * @returns {Promise<check_status>}
 */
async function resolve_status(req: NextRequest): Promise<check_status> {

  const __incorrect: check_status = { code: 'KEY_INCORRECT', message: 'Key is wrong or deleted.' }

  const sp        = req.nextUrl.searchParams
  const script_id = (sp.get('script_id') ?? '').trim()
  const key       = (sp.get('key')       ?? '').trim()

  // - shape gate: bad key / script id reads as "incorrect" (no distinct error → no enumeration). - \\
  if (!__key_pattern.test(key))                            return __incorrect
  if (!/^[0-9a-f-]{36}$/i.test(script_id))                 return __incorrect

  // - request signature: the SDK library signs every check with a time-stamped custom hash over    - \\
  // - (key, version, script_id, time). reject forged / replayed / direct calls BEFORE touching the  - \\
  // - DB. fully generic failure (KEY_INCORRECT) so an attacker can't tell a bad sig from a bad key.  - \\
  const __signed = sdk_verify({
    key,
    script_id,
    client_time: req.headers.get('_clienttime') ?? '',
    signature  : req.headers.get('_7s')         ?? '',
    signature2 : req.headers.get('_z')          ?? '',
  })
  if (!__signed) return __incorrect

  // - no .catch here: a thrown error is a transient infra failure (bubbles up → REQUEST_FAILED). a    - \\
  // - genuinely-unknown script returns null (maybeSingle, no error) → uniform KEY_INCORRECT below.    - \\
  const script = await retry_read('script_by_id', () => projects.script_by_id(script_id))
  if (!script) return __incorrect

  const __now   = Math.floor(Date.now() / 1000)

  // - HWID source-of-truth = the executor-injected `<executor>-fingerprint` header (same one the   - \\
  // - loader binds against), hashed with SESSION_SECRET. the SDK library rides the executor's       - \\
  // - request() so the header arrives automatically. when absent (e.g. plain HttpGet) we simply     - \\
  // - skip the HWID-lock check — this is a UX pre-flight, the loader is the real gate.              - \\
  const __exec_fp = middleware.get_executor_fingerprint(req)
  const __hwid    = __exec_fp
    ? await hash.hash_hwid(__exec_fp.fingerprint, env.session_secret()).catch(() => null)
    : null

  // - 1. claimed key (users table). check ban → expiry → HWID lock. a thrown lookup propagates as a   - \\
  // - transient REQUEST_FAILED — never silently swallowed into a false "incorrect" for a real key.    - \\
  const u = await retry_read('user_by_key', () => users_dal.user_by_key(script.project_id, key))
  if (u) {

    if (u.status === 'banned' || (u.ban_until != null && u.ban_until > __now)) {
      return { code: 'KEY_BANNED', message: u.ban_reason ? `Banned: ${u.ban_reason}` : 'This key is banned.' }
    }

    // - frozen before expired: a frozen key's key_expire may be past, but it's paused not expired. - \\
    if (u.frozen_at != null) {
      return { code: 'KEY_FROZEN', message: 'This key is frozen.' }
    }

    if (u.key_expire != null && u.key_expire < __now) {
      return { code: 'KEY_EXPIRED', message: 'This key has expired.' }
    }

    // - only flag HWID lock when the key is actually bound AND the caller sent a HWID to compare. - \\
    if (u.fingerprint && __hwid && u.fingerprint !== __hwid) {
      return { code: 'KEY_HWID_LOCKED', message: 'Key is linked to a different HWID. Reset it to continue.' }
    }

    return {
      code          : 'KEY_VALID',
      message       : 'Key is valid.',
      loader_handoff: __hwid ? mint_sdk_loader_handoff(script_id, key, __hwid) : undefined,
      data          : {
        auth_expire     : u.key_expire ?? 0,
        total_executions: u.total_executions,
        note            : u.key_note ?? null,
        hwid_locked     : Boolean(u.fingerprint),
      },
    }
  }

  // - 2. unclaimed key (unused_keys). valid until claimed; HWID not bound yet. thrown = transient. - \\
  const unclaimed = await retry_read('unused_get', () => unused_keys.unused_get(key, script.project_id))
  if (unclaimed) {
    if (unclaimed.key_expire != null && unclaimed.key_expire < __now) {
      return { code: 'KEY_EXPIRED', message: 'This key has expired.' }
    }
    return {
      code          : 'KEY_VALID',
      message       : 'Key is valid.',
      loader_handoff: __hwid ? mint_sdk_loader_handoff(script_id, key, __hwid) : undefined,
      data          : {
        auth_expire     : unclaimed.key_expire ?? 0,
        total_executions: 0,
        note            : unclaimed.key_note ?? null,
        hwid_locked     : false,
      },
    }
  }

  return __incorrect

}
