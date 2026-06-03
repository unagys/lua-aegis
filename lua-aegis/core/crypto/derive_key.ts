// - cdn key derivation — shared between preload endpoint and auth/start - \\

import { createHmac } from 'node:crypto'

/**
 * @description derive the cdn_key from bootstrap verifier fields.
 *   both /api/v8/preload and /api/v8/auth/start derive the same key independently,
 *   so only a client holding a valid bootstrap can decrypt the cdn blob.
 *
 * @param {number} seed   - uint32 random seed from _bsdata0
 * @param {number} va     - uint32 verifier_a = MD5(secret+seed)[0:8] as uint32
 * @param {number} vb     - uint32 verifier_b = MD5(secret+seed)[8:16] as uint32
 * @param {string} secret - BOOTSTRAP_SECRET env var
 * @returns {string} 32-char hex key suitable for AK1 cipher
 */
export function derive_cdn_key(seed: number, va: number, vb: number, secret: string): string {

  const data = `${seed >>> 0}:${va >>> 0}:${vb >>> 0}`
  return createHmac('sha256', secret).update(data).digest('hex').slice(0, 32)

}

/**
 * @description derive a stable cdn_key for FFA scripts.
 *   FFA scripts skip Kkr validation — key is derived from script_uuid + secret only.
 *   both /api/v9/preload and /api/v9/auth/start use this for sessions with key_label = 'ffa'.
 *
 *   H3 fix: when build_tag is provided (a re-obfuscated format-2 script's obf_build), the key
 *   rotates per build so a captured FFA cdn_key dies on the next re-upload. build_tag is OMITTED
 *   (null/undefined) for legacy blobs — the fallback is byte-identical to the original formula so
 *   existing FFA blobs in R2 keep decrypting unchanged.
 *
 * @param {string} script_uuid       - UUID of the script
 * @param {string} secret            - BOOTSTRAP_SECRET env var
 * @param {string|null} [build_tag]  - per-build tag (scripts.obf_build); null/undefined = legacy
 * @returns {string} 32-char hex key
 */
export function derive_ffa_cdn_key(script_uuid: string, secret: string, build_tag?: string | null): string {

  const data = build_tag ? `ffa:${script_uuid}:${build_tag}` : `ffa:${script_uuid}`
  return createHmac('sha256', secret).update(data).digest('hex').slice(0, 32)

}

/**
 * @description derive the per-build INNER key (IK) that encrypts the format-2 CORE blob stored in R2.
 *   rotates on every re-obfuscation (build_tag changes). NEVER leaves the server — the loader never
 *   receives IK; the server decrypts CORE with IK at /start and re-keys per session. This is what
 *   makes a captured R2/preload artifact inert without a live authenticated /start.
 *
 * @param {string} script_uuid - UUID of the script (scripts.id)
 * @param {string} build_tag   - per-build tag (scripts.obf_build)
 * @param {string} secret      - BOOTSTRAP_SECRET env var
 * @returns {string} 32-char hex key for the AK1 cipher
 */
export function derive_inner_key(script_uuid: string, build_tag: string, secret: string): string {

  return createHmac('sha256', secret).update('ikv1:' + script_uuid + ':' + build_tag).digest('hex').slice(0, 32)

}

/**
 * @description derive the per-SESSION re-key (rk) used to re-encrypt the inner core for one execution.
 *   keyed by the per-session envelope key (which the loader already holds from /init and which never
 *   reappears on the wire after /init) and bound to the /init canonical HWID, so the loader can
 *   recompute rk locally — rk itself is NEVER transmitted. session_env_key is the 64-char hex output
 *   of derive_envelope_key(secret, session_id, 'session'); hwid is the /init canonical hwid hash.
 *
 * @param {string} session_env_key - per-session envelope key (64-char hex), HMAC key material
 * @param {string} hwid            - /init canonical hwid hash (server: session.hwid · loader: ctx.local_hwid)
 * @returns {string} 32-char hex key for the AK1 cipher
 */
export function derive_rekey_key(session_env_key: string, hwid: string): string {

  // - hex-decode the 64-char hex env key to raw bytes so server + loader (hmac_sha256.hex) match. - \\
  const __key = (session_env_key.length === 64 && /^[0-9a-fA-F]+$/.test(session_env_key))
    ? Buffer.from(session_env_key, 'hex')
    : Buffer.from(session_env_key, 'utf8')
  return createHmac('sha256', __key).update('rkv1:' + hwid).digest('hex').slice(0, 32)

}

/**
 * @description derive the per-script constant-weave key W. stable per script (the woven blob is static
 *   at rest like the obfuscated blob), but it NEVER travels the wire in the clear — at /start the server
 *   sends it as `g = ak1_encrypt_b64(W, rk)`, bound to the live session via the per-session rk. the
 *   loader recovers W with the rk it recomputes locally, then feeds it to the wrapper's __uw shim so the
 *   woven literals decode. a dumped/env-logged copy without a live /start has no W → literals stay garbage.
 *
 *   returns the FULL 64-char hex digest (not sliced) so the loader's `hmac_sha256.hex` treats it as a
 *   hex key and hex-decodes it to 32 key bytes — matching how the TS keystream keys HMAC. a 32-char key
 *   would instead be taken as raw bytes by the loader and the keystreams would diverge.
 *
 * @param {string} label  - stable per-script label (the script UUID / scripts.id)
 * @param {string} secret - BOOTSTRAP_SECRET env var
 * @returns {string} 64-char hex weave key W
 */
export function derive_weave_key(label: string, secret: string): string {

  return createHmac('sha256', secret).update('weavev1:' + label).digest('hex')

}
