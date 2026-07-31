// - /start pipelining — the per-session re-key is the single heaviest thing on the auth critical path - \\
// - (decrypt CORE with the inner key, then re-encrypt the WHOLE body under rk). every input it needs   - \\
// - is already known at /init, so we start it there and park the result here. /start then reads it     - \\
// - instead of computing it. the two-call protocol, its wire, and its ordering are untouched.          - \\
// -                                                                                                    - \\
// - SAFETY: the cache key includes the hwid the blob was keyed WITH. rk = f(session_env_key, hwid), so - \\
// - a session whose /start commits a different hwid simply misses and recomputes — a wrongly-keyed body - \\
// - can never be served. entries are single-use and short-lived. - \\

import { rekey_core, weave_field } from './_v9_rekey'

// - a session goes /init → /start in well under a second; 30s is generous headroom for a slow client - \\
// - while keeping at most a few seconds of sessions resident. - \\
const __precompute_ttl_ms = 30_000

// - hard cap so a burst (or a client that never reaches /start) cannot grow this without bound. the    - \\
// - re-keyed body is the largest thing we hold, so this is the memory-sensitive knob. - \\
const __precompute_limit  = 512

interface __precomputed {
  reblob    : string | null
  weave_g   : string | null
  expires_at: number
}

const __store = new Map<string, __precomputed>()

/**
 * @description build the cache key. the hwid is part of the key because rk is derived from it — a
 *   mismatch must miss rather than return a body the loader cannot decrypt.
 * @param {string} session_id - session uuid
 * @param {string} hwid - session hwid the body was re-keyed against
 * @returns {string} composite key
 */
function __key(session_id: string, hwid: string): string {

  return session_id + '|' + hwid

}

/**
 * @description drop expired entries, then evict oldest-first while over the size cap. Map iteration is
 *   insertion order, so the first key is the oldest.
 * @returns {void}
 */
function __evict(): void {

  const __now = Date.now()
  for (const [__k, __v] of __store) {
    if (__v.expires_at <= __now) __store.delete(__k)
  }
  while (__store.size >= __precompute_limit) {
    const __oldest = __store.keys().next().value
    if (__oldest === undefined) break
    __store.delete(__oldest)
  }

}

/**
 * @description start the per-session re-key + weave derivation in the background, right after /init has
 *   answered. never awaited by the caller and never throws outward: a failure just leaves the cache
 *   empty so /start computes inline exactly as it does today.
 * @param {object|null} script_row - script row (obf_format / obf_build / obfuscated_file_path / obf_weave / weave_id)
 * @param {string} session_id - session uuid issued by /init
 * @param {string} session_hwid - canonical hwid /init resolved for this session
 * @param {string} bs_secret - bootstrap secret
 * @returns {void}
 */
export function prime_start_payload(
  script_row  : Parameters<typeof rekey_core>[0] & Parameters<typeof weave_field>[0],
  session_id  : string,
  session_hwid: string,
  bs_secret   : string,
): void {

  if (!script_row || !session_id || !session_hwid) return

  __evict()

  void (async () => {
    try {
      const __reblob  = await rekey_core(script_row, session_id, session_hwid, bs_secret)
      const __weave_g = weave_field(script_row, session_id, session_hwid, bs_secret)
      // - nothing to hand over → don't hold an entry just to say "null". - \\
      if (__reblob === null && __weave_g === null) return
      // - async primes can all pass the first cap check before their file read resolves. evict again - \\
      // - at insertion time so a burst can never commit more than the hard limit.                     - \\
      __evict()
      __store.set(__key(session_id, session_hwid), {
        reblob    : __reblob,
        weave_g   : __weave_g,
        expires_at: Date.now() + __precompute_ttl_ms,
      })
    } catch {
      // - swallow: /start recomputes inline. a precompute failure must never surface to the client. - \\
    }
  })()

}

/**
 * @description claim a primed payload for this session. single-use — the entry is removed on read so a
 *   replayed /start can never be served from cache.
 * @param {string} session_id - session uuid
 * @param {string} session_hwid - hwid /start committed for this session
 * @returns {{ reblob: string | null; weave_g: string | null } | null} primed payload, or null to compute inline
 */
export function claim_start_payload(
  session_id  : string,
  session_hwid: string,
): { reblob: string | null; weave_g: string | null } | null {

  const __k = __key(session_id, session_hwid)
  const __v = __store.get(__k)
  if (!__v) return null
  __store.delete(__k)
  if (__v.expires_at <= Date.now()) return null
  return { reblob: __v.reblob, weave_g: __v.weave_g }

}
