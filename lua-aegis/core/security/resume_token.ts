import { randomBytes } from 'node:crypto'
import { get_redis }   from '@core/cache/redis'

// - resume-token store — backs LGS_ExecOnRejoin (queue_on_teleport re-exec). a token is minted at    - \\
// - /api/v9/auth/rt from inside an authenticated session and consumed once at /api/v9/auth/rs after   - \\
// - the player rejoins. Redis-only by design: the token is short-lived (TTL below) + single-use, so   - \\
// - a PG fallback would add a write path for no durability benefit. when Redis is absent the mint      - \\
// - returns null and the loader silently skips arming (graceful — script still runs without rejoin).  - \\
// -                                                                                                    - \\
// - the token maps ONLY to a session_id; HWID is NOT stored here — /rs re-checks the live device      - \\
// - against the session binding (session_check_binding) so a stolen token from a different device is   - \\
// - rejected. one outstanding token per session: a fresh mint deletes the prior one.                   - \\

// - 120s covers a slow teleport+load. shorter than the 300s active-session TTL so a resume always lands - \\
// - inside the still-live session window; a teleport slower than this falls back to a fresh /init.       - \\
const __resume_token_ttl_s = 120

function __tok_key(rt: string): string  { return `resume_token:tok:${rt}` }
function __sess_key(sid: string): string { return `resume_token:sess:${sid}` }

/**
 * @description mint a single-use resume token bound to a session_id. invalidates any prior outstanding
 *   token for the same session (one outstanding at a time). returns null when Redis is unavailable so
 *   the caller can report `resume_unavailable` and the loader skips arming.
 * @param {string} session_id
 * @returns {Promise<string | null>} 64-hex token, or null when Redis is down
 */
export async function mint_resume_token(session_id: string): Promise<string | null> {

  const redis = get_redis()
  if (!redis) return null

  const rt = randomBytes(32).toString('hex')

  try {
    // - kill the previous outstanding token for this session (single outstanding). best-effort. - \\
    const __prev = await redis.get(__sess_key(session_id))
    if (__prev) await redis.del(__tok_key(__prev))

    await redis.set(__tok_key(rt),          JSON.stringify({ session_id }), 'EX', __resume_token_ttl_s)
    await redis.set(__sess_key(session_id), rt,                             'EX', __resume_token_ttl_s)
    return rt
  } catch {
    return null
  }

}

/**
 * @description atomically consume (read + delete) a resume token. returns the bound session_id, or null
 *   when the token is missing / expired / already used. single-use via GETDEL so a replay sees a miss.
 * @param {string} rt - 64-hex token presented at /rs
 * @returns {Promise<string | null>} the bound session_id, or null on miss
 */
export async function consume_resume_token(rt: string): Promise<string | null> {

  if (typeof rt !== 'string' || !/^[0-9a-f]{64}$/.test(rt)) return null

  const redis = get_redis()
  if (!redis) return null

  try {
    // - GETDEL is atomic (Redis >= 6.2). returns the value AND removes it in one round-trip so a    - \\
    // - concurrent replay can never read the same token twice.                                       - \\
    const raw = await redis.getdel(__tok_key(rt))
    if (!raw) return null

    let __parsed: { session_id?: unknown }
    try { __parsed = JSON.parse(raw) } catch { return null }
    const __sid = typeof __parsed.session_id === 'string' ? __parsed.session_id : null
    if (!__sid) return null

    // - clean up the session→token pointer so a later mint for the same session starts clean. - \\
    await redis.del(__sess_key(__sid)).catch(() => {})
    return __sid
  } catch {
    return null
  }

}
