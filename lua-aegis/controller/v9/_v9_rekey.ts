import * as ak1                    from '@core/crypto/ak1'
import { derive_inner_key,
         derive_rekey_key,
         derive_weave_key }        from '@core/crypto/derive_key'
import { derive_envelope_key }     from '@core/crypto/envelope'
import { get_script_file_cached }  from '@core/storage/r2'
import { __FORMAT2_MIN_LOADER_VERSION,
         __WEAVE_MIN_LOADER_VERSION } from '@core/loader/loader_version'

// - shared per-session re-key helpers used by BOTH /api/v9/auth/start AND /api/v9/auth/rs (resume). - \\
// - kept in one module so the security-critical rk derivation can never drift between the two paths. - \\

// - Layer A flag: extend the per-session rk re-key to format-1 scripts (close the /pl cdn_key leak  - \\
// - without re-upload). OFF by default → format-1 keeps the legacy cdn_key path (zero behavior change). - \\
export function is_fmt1_rekey_enabled(): boolean {
  return process.env.LUA_AEGIS_FMT1_REKEY === '1'
}

// - blob cache is DEFAULT-ON (Luarmor-style): every non-FFA format-1 script gets a BUILD-STABLE        - \\
// - cdn_key (derive_ffa_cdn_key) so the loader caches its blob across runs. single source of truth so  - \\
// - /pl, /auth/start, AND the bootstrap feature-flag bit can NEVER disagree. ops kill-switch: set       - \\
// - LUA_AEGIS_CACHE_DISABLE=1 to turn caching OFF site-wide (reverts non-FFA to the seed-based ~5min    - \\
// - key, no rebuild needed). high-value scripts that must NOT be cached → use format-2 (per-session,    - \\
// - device-bound reblob → never cached regardless of this switch). - \\
export function is_cache_enabled(): boolean {
  return process.env.LUA_AEGIS_CACHE_DISABLE !== '1'
}

/**
 * @description audit C1 — server per-session re-key. for a format-2 script, R2 holds CORE =
 *   AK1(branded-luraph, IK) where IK = derive_inner_key(uuid, obf_build) NEVER leaves the server. we
 *   decrypt CORE with IK, then re-encrypt with rk = derive_rekey_key(session_env_key, session.hwid) — a
 *   per-session key the loader recomputes locally but which is never transmitted. so a captured CORE /
 *   preload blob is inert without a live authenticated /start (or /rs). returns the re-keyed blob
 *   (base64url) or null for format-1 / any failure (caller falls back to the legacy cdn_key path).
 *   NEVER logs IK / rk / the blob.
 * @param {object|null} script_row
 * @param {string} session_id
 * @param {string} session_hwid
 * @param {string} bs_secret
 * @returns {Promise<string | null>}
 */
export async function rekey_core(
  script_row  : { id: string; obf_format?: number; obf_build?: string | null; obfuscated_file_path: string | null } | null,
  session_id  : string,
  session_hwid: string,
  bs_secret   : string,
): Promise<string | null> {

  if (!script_row || !script_row.obfuscated_file_path) return null
  const __fmt = script_row.obf_format ?? 1

  let user_obf: string | null
  if (__fmt >= 2) {
    // - format-2: R2 holds AK1(branded-luraph, IK); IK never leaves the server. - \\
    if (!script_row.obf_build) return null
    let core: string
    try   { core = await get_script_file_cached(script_row.obfuscated_file_path) }
    catch { return null }
    user_obf = ak1.ak1_decrypt_b64(core, derive_inner_key(script_row.id, script_row.obf_build, bs_secret))
  } else {
    // - Layer A (format-1 rk): R2 holds the branded-luraph blob plaintext-at-rest. re-key ONLY when - \\
    // - the flag is on; off → null → caller falls back to the legacy cdn_key path (unchanged).        - \\
    if (!is_fmt1_rekey_enabled()) return null
    try   { user_obf = await get_script_file_cached(script_row.obfuscated_file_path) }
    catch { return null }
  }
  if (!user_obf) return null

  const session_env_key = derive_envelope_key(bs_secret, session_id, 'session')
  const rk              = derive_rekey_key(session_env_key, session_hwid)
  return ak1.ak1_encrypt_b64(user_obf, rk)

}

/**
 * @description constant-weave (C1.a): the per-session weave field `g`. when a script is WOVEN the loader
 *   needs the per-script key W to drive its __uw decoder. W = derive_weave_key(weave_id) is AK1-encrypted
 *   under the SAME per-session rk the format-2 reblob uses (HWID-bound, recomputed by the loader, NEVER
 *   transmitted). un-woven scripts → null → no `g`. mirrors rekey_core's rk derivation exactly.
 * @param {object|null} script_row
 * @param {string} session_id
 * @param {string} session_hwid
 * @param {string} bs_secret
 * @returns {string | null}
 */
export function weave_field(
  script_row  : { obf_weave?: boolean; weave_id?: string | null } | null,
  session_id  : string,
  session_hwid: string,
  bs_secret   : string,
): string | null {

  if (!script_row?.obf_weave || !script_row.weave_id) return null
  const W  = derive_weave_key(script_row.weave_id, bs_secret)
  const rk = derive_rekey_key(derive_envelope_key(bs_secret, session_id, 'session'), session_hwid)
  return ak1.ak1_encrypt_b64(W, rk)

}

/**
 * @description loader-version delivery gate, shared by BOTH /start AND /rs so it can NEVER drift. a
 *   re-keyed body (format-2 / fmt1-rekey) needs a loader that runs the reblob path; a WOVEN body ships
 *   the weave key `g` AND bakes an arity-2 wrapper — an older loader passes only 1 arg → the wrapper's
 *   arity gate false-kicks a LEGIT session. so when the session's loader is too old for what we're about
 *   to deliver, the caller must kick OUTDATED_LOADER (→ self-heal to a new build) instead of serving an
 *   undecodable reblob or a broken arity-2 woven wrapper. PURE decision (no NextResponse) so the rekey
 *   module stays kick-construction-free; each controller builds its own kick from the result.
 * @param {number} obf_format - script obfuscation format (1 = legacy, 2 = re-keyed)
 * @param {boolean} obf_weave - script is constant-woven (ships `g`, arity-2 wrapper)
 * @param {Record<string, unknown> | null | undefined} metadata - session metadata (carries loader_version)
 * @returns {{ outdated: boolean; weave_only: boolean }} outdated → caller kicks; weave_only picks the reason
 */
export function loader_delivery_block(
  obf_format: number,
  obf_weave : boolean,
  metadata  : Record<string, unknown> | null | undefined,
): { outdated: boolean; weave_only: boolean } {

  // - a body ships re-keyed when fmt2 (always) OR fmt1 w/ rekey-flag → loader must support reblob. a   - \\
  // - body ships `g` (and an arity-2 wrapper) when WOVEN → loader must thread W. gate against the       - \\
  // - highest applicable minimum; neither applies → never blocks.                                       - \\
  const __needs_reblob = obf_format >= 2 || is_fmt1_rekey_enabled()
  if (!__needs_reblob && !obf_weave) return { outdated: false, weave_only: false }
  const __min = Math.max(
    __needs_reblob ? __FORMAT2_MIN_LOADER_VERSION : 0,
    obf_weave      ? __WEAVE_MIN_LOADER_VERSION   : 0,
  )
  const __session_lv = typeof metadata?.loader_version === 'number' ? metadata.loader_version as number : 0
  return { outdated: __session_lv < __min, weave_only: obf_weave && !__needs_reblob }

}
