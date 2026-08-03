// - bootstrap generator — returns the _bsdata0 stub lua that the v4 loader endpoint serves - \\
// - on cache miss the bootstrap fetches the full init loader from /api/v8/init/{uuid}.lua - \\

import { randomBytes, createHash, createHmac } from 'node:crypto'
import { readFileSync, statSync }              from 'node:fs'
import { join }                                from 'node:path'
import { env, req_secret }                     from '@/lib/env'
import { ak1_encrypt }                         from '@core/crypto/ak1'
import { bootstrap_v2_enabled, preinit_enabled } from '@core/loader/weave_flag'

// - generate a short random variable name safe for Lua - \\
function _rv(): string {
  return '_' + randomBytes(3).toString('hex')
}

/**
 * @description escape a JS string for use as a Lua double-quoted string literal. handles \\ and "
 *   plus common control chars. owner-supplied script names go through this; the dashboard caps name
 *   length at 64 chars so worst-case literal stays small.
 * @param {string} s - input string (may contain quotes / backslashes / control chars)
 * @returns {string} escaped body, safe to wrap in `"..."` for emission into Lua source
 */
function _lua_escape(s: string): string {

  return s
    .replace(/\\/g, '\\\\')
    .replace(/"/g,  '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    .replace(/[\x00-\x1f]/g, '')   // - strip remaining control chars - \\

}

// - resolved once at module load. the luaegisinit.luau route picks BY NODE_ENV: production serves - \\
// - the obfuscated artifact, every other env serves the plain template. both paths live here so    - \\
// - the executor cache key is derived from the file this deployment actually hands out.             - \\
const __template_path   = join(process.cwd(), 'core', 'loader', 'loader.template.lua')
const __obfuscated_path = join(process.cwd(), 'core', 'loader', 'loader.obfuscated.luau')

/**
 * @description return the exact served loader digest and a cache identity that changes with its file.
 *   Development mirrors the route substitutions before hashing; production hashes the promoted bytes.
 * @returns {{ tag: string; sha256: string }} cache tag and expected content digest
 */
function __served_artifact_identity(): { tag: string; sha256: string } {

  const __use_artifact = process.env.NODE_ENV === 'production'
    || process.env.LOADER_CUSTOMER_E2E_RUNTIME === '1'
  const __path = __use_artifact ? __obfuscated_path : __template_path

  try {
    const __st = statSync(__path)
    let __body = readFileSync(__path, 'utf8')

    if (!__use_artifact) {
      const __secret = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
      const __master = createHmac('sha256', __secret).update('bsdata-master-v1').digest('hex')
      const __cipher = createHmac('sha256', __secret).update('bsdata-cipher-v1').digest('hex')
      const __handoff_cipher = createHmac('sha256', __secret).update('sdk-loader-handoff-cipher-v2').digest('hex')
      const __handoff_mac    = createHmac('sha256', __secret).update('sdk-loader-handoff-mac-v2').digest('hex')
      __body = __body
        .replace(/__AEGIS_BASE_URL__/g, env.app_url.replace(/'/g, "\\'"))
        .replace(/__AEGIS_BSDATA_HMAC_KEY__/g, __master)
        .replace(/__AEGIS_BSDATA_CIPHER_KEY__/g, __cipher)
        .replace(/__AEGIS_SDK_HANDOFF_CIPHER_KEY__/g, __handoff_cipher)
        .replace(/__AEGIS_SDK_HANDOFF_MAC_KEY__/g, __handoff_mac)
        .replace(/__AEGIS_LOADER_VERSION__/g, '0')
    }

    const __sha256 = createHash('sha256').update(__body).digest('hex')
    return { tag: `${Math.floor(__st.mtimeMs)}-${__st.size}-${__sha256}`, sha256: __sha256 }
  } catch {
    // - mid-deploy file swap: fail OPEN with a per-build-unique tag so the bootstrap refetches - \\
    // - instead of pinning whatever body a shared cache happens to be holding.                  - \\
    const __nonce = randomBytes(8).toString('hex')
    return { tag: `na-${__nonce}`, sha256: '' }
  }

}

// - nibble → 4-char expansion table (charset: A-Z 0-9 . _ -) - \\
const __quad: readonly string[] = [
  'L0R.', '1ECB', 'D2A_', '3B4-', 'A4G7', '58BC', '6C.D', '7E_R',
  '89L1', '9ZAC', 'AB3D', 'BE2-', 'C1_5', 'D4L8', 'E7B0', 'F.R6',
]

// - hardcoded magic values (luaarmor-style identity constants) - \\
const __magic_a = 2851531
const __magic_b = 2645682

/**
 * @description expand a 32-char hex UUID to a 128-char obfuscated string.
 *   each hex nibble → 4 chars from charset A-Z 0-9 . _ -
 * @param {string} uuid_hex - 32 hex chars (UUID without dashes)
 * @returns {string} 128-char encoded string
 */
function _encode_id(uuid_hex: string): string {

  let out = ''
  for (const c of uuid_hex.toLowerCase()) {
    out += __quad[parseInt(c, 16)]
  }
  return out

}

/**
 * @description compute a uint32 checksum (sum of all 16 bytes mod 2^32)
 * @param {string} uuid_hex - 32 hex chars
 * @returns {number}
 */
function _checksum(uuid_hex: string): number {

  const bytes = Buffer.from(uuid_hex, 'hex')
  return (Array.from(bytes) as number[]).reduce((a: number, b: number) => (a + b) & 0xffffffff, 0)

}

/**
 * @description generate n random bytes and return BOTH the Lua source literal (for emission into
 *   _bsdata0) AND the raw byte buffer (for HMAC canonical input — must match what the loader sees
 *   after Lua parses the literal). use this whenever a slot's value is a binary blob, NOT for
 *   strings/numbers where the literal form matches the runtime form 1:1.
 * @param {number} n
 * @returns {{ literal: string; raw: Buffer }}
 */
function _lua_bytes_with_raw(n: number): { literal: string; raw: Buffer } {

  const bytes = randomBytes(n)
  const literal = '"' + Array.from(bytes).map(b => '\\' + b).join('') + '"'
  return { literal, raw: Buffer.from(bytes) }

}

/**
 * @description compute feature flags bitmask from script fields
 *   bit 0 = ffa_mode, bit 1 = dev_consoles, bit 2 = heartbeat,
 *   bit 3 = fast_mode, bit 4 = auto_sec_update, bit 5 = cacheable (non-FFA blob cache opt-in)
 *   bit 6 = deferred_body (script body arrives at /start, so /pl carries no executable bytes)
 * @param {{ ffa_mode, dev_consoles, heartbeat, fast_mode, auto_sec_update, cacheable, deferred_body }} s
 * @returns {number}
 */
function _flags(s: {
  ffa_mode       : boolean
  dev_consoles   : boolean
  heartbeat      : boolean
  fast_mode      : boolean
  auto_sec_update: boolean
  cacheable      : boolean
  deferred_body  : boolean
}): number {

  let f = 0
  if (s.ffa_mode)        f |= 1
  if (s.dev_consoles)    f |= 2
  if (s.heartbeat)       f |= 4
  if (s.fast_mode)       f |= 8
  if (s.auto_sec_update) f |= 16
  // - bit 5: caller passes the ALREADY-resolved value (cache default-ON for format-1, killable via    - \\
  // - LUA_AEGIS_CACHE_DISABLE; format-2 excluded). loader opens its blob_cache gate when this is set.  - \\
  if (s.cacheable)       f |= 32
  // - bit 6: format-2 / fmt1-rekey deliver the real body in the /start response, so /pl returns only a - \\
  // - marker. signed here (slot 10 is inside the HMAC canonical) so the loader can skip that wasted    - \\
  // - fetch on a FRESH run — the resume path already had an equivalent `f2` hint. old loaders ignore    - \\
  // - the unknown bit and keep fetching, so this is additive.                                            - \\
  if (s.deferred_body)   f |= 64
  return f

}

/**
 * @description build the _bsdata0 bootstrap Lua source for a script.
 *   returned by GET /scripts/v4/loaders/{uuid}.lua
 *
 *   on cache hit  → readfile("luaegisinit.luau") from executor workspace
 *   on cache miss → HttpGet /scripts/v4/req/luaegisinit.luau (requires Roblox/WinInet UA)
 *                  → writefile("luaegisinit.luau") → loadstring() → run
 *
 *   _bsdata0 indices:
 *     [1]  seed           uint32 random
 *     [2]  encoded_id     128-char project id obfuscation
 *     [3]  checksum_v     uint32 project checksum
 *     [4]  hwid_salt      16 random bytes lua escape
 *     [5]  build_ts       unix timestamp
 *     [6]  verifier_a     MD5(secret+seed)[0:8] as uint32
 *     [7]  verifier_b     MD5(secret+seed)[8:16] as uint32
 *     [8]  magic_a        hardcoded identity constant
 *     [9]  magic_b        hardcoded identity constant
 *     [10] flags          feature bitmask
 *     [11] fingerprint    sha1 project fingerprint
 *     [12] secret_bytes   16 random bytes
 *     [13] script_uuid    UUID of the script
 *     [14] app_url        public app base URL
 *     [15] version        script version string
 *     [16] heartbeat_iv   heartbeat interval seconds
 *
 *   named (non-positional) trailer fields — do NOT shift slot indices:
 *     __nd   auth node base-urls, comma-joined. lets the loader resolve its session host WITHOUT
 *            the serial /server/sync round-trip.
 *     __ndf  drained node base-urls, comma-joined. loader skips these.
 *     __ndc  exact origin compatibility-contract identity.
 *     __nds  HMAC binding the contract, live nodes, and unavailable nodes.
 *
 * @param {object} params
 * @param {string} params.script_uuid         - UUID of the script row
 * @param {string} params.project_id          - UUID of the parent project
 * @param {string} params.app_url             - public app base URL
 * @param {string} params.version             - script version string
 * @param {number} params.heartbeat_interval  - heartbeat interval in seconds
 * @param {object} params.flags_src           - script feature flags fields
 * @param {string[]} params.auth_nodes        - live auth node base-urls (optional)
 * @param {string[]} params.auth_nodes_drained - drained auth node base-urls (optional)
 * @param {string} params.auth_nodes_contract - compatibility contract shared by every live node
 * @returns {string} bootstrap Lua source
 */
export function build_bootstrap(params: {
  script_uuid        : string
  project_id         : string
  app_url            : string
  version            : string
  heartbeat_interval : number
  script_name       ?: string
  preinit_code      ?: string
  flags_src          : {
    ffa_mode       : boolean
    dev_consoles   : boolean
    heartbeat      : boolean
    fast_mode      : boolean
    auto_sec_update: boolean
    cacheable      : boolean
    deferred_body  : boolean
  }
  auth_nodes        ?: string[]
  auth_nodes_drained?: string[]
  auth_nodes_contract?: string
  dev_token         ?: string
}): string {

  const { script_uuid, project_id, app_url, version, heartbeat_interval, flags_src } = params
  const script_name  = params.script_name ?? ''
  const preinit_code = params.preinit_code ?? ''

  const secret      = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  // - v2 slot cipher key: 64-hex, derived from BOOTSTRAP_SECRET, baked into the loader via             - \\
  // - __AEGIS_BSDATA_CIPHER_KEY__. used as the AK1 key for the leaky slots — only the server + loader   - \\
  // - hold it, and AK1's per-slot random salt makes every slot's keystream unique (no crib / reuse).   - \\
  const __cipher_key = createHmac('sha256', secret).update('bsdata-cipher-v1').digest('hex')
  const uuid_hex    = script_uuid.replace(/-/g, '').toLowerCase()
  const project_hex = project_id.replace(/-/g, '').toLowerCase()
  const seed        = randomBytes(4).readUInt32BE(0)
  const build_slug  = uuid_hex.slice(0, 8)

  // - _bsdata0 fields - \\
  const encoded_id   = _encode_id(project_hex)
  const checksum_v   = _checksum(project_hex)
  // - hwid_salt is a 16-byte binary blob; keep both the Lua literal AND the raw bytes so the v9   - \\
  // - bsdata HMAC can match what the loader sees post-Lua-parse. JS String() of the literal would   - \\
  // - serialize the backslash-escaped source, not the parsed bytes.                                  - \\
  const __hwid_salt_pair = _lua_bytes_with_raw(16)
  const hwid_salt        = __hwid_salt_pair.literal
  const build_ts         = Math.floor(Date.now() / 1000)
  const md5_hex      = createHash('md5').update(secret + seed).digest('hex')
  const verifier_a   = (parseInt(md5_hex.slice(0,  8), 16)) >>> 0
  const verifier_b   = (parseInt(md5_hex.slice(8, 16), 16)) >>> 0
  const flags        = _flags(flags_src)

  // - preload token: AK1-encrypt({u,s,a,b,t}) with HMAC(secret, 'ae-pl-v1') - \\
  const pl_key   = createHmac('sha256', secret).update('ae-pl-v1').digest('hex').slice(0, 32)
  const pl_token = ak1_encrypt(
    JSON.stringify({ u: script_uuid, s: seed, a: verifier_a, b: verifier_b, t: build_ts }),
    pl_key,
  )

  // - gyj access token: second AK1-encrypted token — must match s= internals on server - \\
  const gyj_key   = createHmac('sha256', secret).update('ae-gyj-v1').digest('hex').slice(0, 32)
  const gyj_token = ak1_encrypt(
    JSON.stringify({ g: script_uuid, x: seed, n: build_ts, v: verifier_a ^ verifier_b }),
    gyj_key,
  )

  // - wire keys: separate outer obfuscation per token — s= and gyj look unrelated on wire - \\
  const s_wire_key   = createHmac('sha256', secret).update('ae-s0-v1').digest('hex').slice(0, 32)
  const gyj_wire_key = createHmac('sha256', secret).update('ae-g1-v1').digest('hex').slice(0, 32)

  const fingerprint        = createHash('sha1').update(project_id + secret + build_slug).digest('hex')
  // - same dual-form treatment as hwid_salt above. - \\
  const __secret_bytes_pair = _lua_bytes_with_raw(16)
  const secret_bytes        = __secret_bytes_pair.literal

  // - parallel arrays: `bsdata_lua_repr` is the Lua source emitted into _bsdata0; `bsdata_raw` is - \\
  // - the value the loader sees after Lua parses (numbers stay numbers; "..." becomes the inner    - \\
  // - string). HMAC slot 21 is computed over the canonical join of bsdata_raw so the loader's      - \\
  // - tostring(bsdata[i]) for i=1..20 produces the same bytes the server signed.                    - \\
  // - M-5 fix: defensive _lua_escape() on every dynamic string slot. app_url + version were the   - \\
  // - latent RCE surface (env + DB column); fingerprint/script_uuid/tokens are hex/UUID-shaped today - \\
  // - but escaping costs nothing and future-proofs against any input path that ever flows in here.    - \\
  // - v2 bootstrap (flag-gated): AK1-ENCRYPT the leaky slots (2/13/14/15) so a dumped _7sync exposes   - \\
  // - only AK1 wire strings — indistinguishable from the token slots, and crib-proof (AK1's per-slot  - \\
  // - random salt → unique keystream per slot, so a known-plaintext on one slot reveals nothing about - \\
  // - the others). only the server + loader hold the key. OFF (default) → quoted plaintext, byte-      - \\
  // - identical to legacy. HMAC canonical (__slots below) UNCHANGED — it signs the DECRYPTED plaintext, - \\
  // - and the loader ak1.decrypts before canonicalizing, so the signature matches.                     - \\
  // - Development always emits encrypted v2 so operators can verify the chain before production. - \\
  // - LUA_AEGIS_BOOTSTRAP_V2 enables production-wide rollout; otherwise production keeps the gate. - \\
  const __is_dev_bs = typeof params.dev_token === 'string' && params.dev_token.length > 0
  const __v2        = __is_dev_bs || bootstrap_v2_enabled()
  const __srepr     = (s: string): string => __v2 ? `"${ak1_encrypt(s, __cipher_key)}"` : `"${_lua_escape(s)}"`

  const __bsdata_lua_repr: (string | number)[] = [
    seed,
    __srepr(encoded_id),                              // - slot 2 project_id: v2 ciphertext, v1 quoted - \\
    checksum_v,
    hwid_salt,
    build_ts,
    verifier_a,
    verifier_b,
    __magic_a,
    __magic_b,
    flags,
    `"${_lua_escape(fingerprint)}"`,
    secret_bytes,
    __srepr(script_uuid),
    __srepr(app_url),
    __srepr(version),
    heartbeat_interval,
    `"${_lua_escape(pl_token)}"`,
    `"${_lua_escape(gyj_token)}"`,
    `"${_lua_escape(s_wire_key)}"`,
    `"${_lua_escape(gyj_wire_key)}"`,
  ]
  // - HMAC canonical: length-prefix format. for each slot: 4-byte big-endian length + raw bytes.   - \\
  // - no separators. avoids any encoding ambiguity (binary slots with arbitrary bytes work; '|' or  - \\
  // - control chars inside a string slot don't break parsing). loader builds the same shape via      - \\
  // - string.char((len>>24)%256, ...) prefix.                                                        - \\
  const __as_text  = (v: string | number) => Buffer.from(String(v), 'utf8')
  const __slots: Buffer[] = [
    __as_text(seed),                                    // 1
    __as_text(encoded_id),                              // 2
    __as_text(checksum_v),                              // 3
    __hwid_salt_pair.raw,                               // 4 — binary
    __as_text(build_ts),                                // 5
    __as_text(verifier_a),                              // 6
    __as_text(verifier_b),                              // 7
    __as_text(__magic_a),                               // 8
    __as_text(__magic_b),                               // 9
    __as_text(flags),                                   // 10
    __as_text(fingerprint),                             // 11
    __secret_bytes_pair.raw,                            // 12 — binary
    __as_text(script_uuid),                             // 13
    __as_text(app_url),                                 // 14
    __as_text(version),                                 // 15
    __as_text(heartbeat_interval),                      // 16
    __as_text(pl_token),                                // 17
    __as_text(gyj_token),                               // 18
    __as_text(s_wire_key),                              // 19
    __as_text(gyj_wire_key),                            // 20
  ]
  const __canonical_chunks: Buffer[] = []
  for (const __s of __slots) {
    const __len_buf = Buffer.alloc(4)
    __len_buf.writeUInt32BE(__s.length, 0)
    __canonical_chunks.push(__len_buf, __s)
  }
  const __canonical = Buffer.concat(__canonical_chunks)

  // - VM-safe canonical v2 uses an ASCII decimal length and colon before every raw slot. The length - \\
  // - keeps binary values unambiguous without relying on virtualized bit32/string.char operations. - \\
  const __canonical_v2 = Buffer.concat(__slots.flatMap((__s) => [
    Buffer.from(`${__s.length}:`, 'ascii'),
    __s,
  ]))

  // - v9 bsdata HMAC: keyed by `bsdata-master-v1` derived from BOOTSTRAP_SECRET. same derivation   - \\
  // - as the luaegisinit.luau route uses to bake the key into the loader template — both sides     - \\
  // - resolve to the same 32-byte key material so the HMAC matches end-to-end. master-key model:   - \\
  // - one extracted key forges bsdata for any script, but slot 13 (script_uuid) inside the signed   - \\
  // - canonical means swapping scripts still invalidates the HMAC; preload tokens stay signed with  - \\
  // - BOOTSTRAP_SECRET directly so a forged bsdata alone can't unlock anything.                     - \\
  const __master_key_buf = createHmac('sha256', secret).update('bsdata-master-v1').digest()       // - raw 32 bytes - \\
  const __bsdata_hmac    = createHmac('sha256', __master_key_buf).update(__canonical).digest('hex')
  const __bsdata_hmac_v2 = createHmac('sha256', __master_key_buf).update(__canonical_v2).digest('hex')

  if (process.env.NODE_ENV !== 'production') {
    const __lens_csv = __slots.map(s => s.length).join(',')
    console.log(`[ - BSDATA_HMAC - ] script=${script_uuid} canonical_len=${__canonical.length} lens=[${__lens_csv}] hmac=${__bsdata_hmac}`)
  }

  // - script_name (unsigned by HMAC) for the loader's debug label. owner-supplied text, capped at 64  - \\
  // - chars by the dashboard. unsigned because it's display-only — wrong name shown briefly during    - \\
  // - loading is a UX bug, not a security bypass. v2 → emit as ANONYMOUS positional slot 22 (AK1       - \\
  // - ciphertext string, NO `__script_name=` key) so a dumped _7sync exposes neither the field name    - \\
  // - nor the value — it looks like just another token. v1 → legacy named string field. either way    - \\
  // - positional slots (1..20) + HMAC slot 21 are unchanged so old loaders keep working.                - \\
  // - slot 22 (script_name) + slot 23/24 (LGS_INIT pre-init) are positional trailers NOT covered by the - \\
  // - 1..20 HMAC. v2 → AK1-encrypted anonymous strings (look like tokens); v1 → named fields. pre-init  - \\
  // - is emitted ONLY when present + v2 + LUA_AEGIS_PREINIT=1, and carries its OWN keyed HMAC (slot 24)  - \\
  // - so the loader verifies it before running — AK1's 16-bit checksum is too weak to gate executable    - \\
  // - code. absent pre-init → trailer byte-identical to the script_name-only form; slot-21 HMAC untouched. - \\
  let __trailer = __v2
    ? `,"${ak1_encrypt(script_name, __cipher_key)}"`
    : `,__script_name="${_lua_escape(script_name)}"`

  if (preinit_code.length > 0 && __v2 && preinit_enabled()) {
    const __pi_ct  = ak1_encrypt(preinit_code, __cipher_key)
    const __pi_sig = createHmac('sha256', __master_key_buf).update(__pi_ct).digest('hex')
    __trailer += `,"${__pi_ct}","${__pi_sig}"`        // - slot 23 = pre-init AK1 ct · slot 24 = keyed HMAC sig - \\
  }

  // - Keep slot 21 byte-compatible for deployed loaders; new loaders prefer this named v2 proof. - \\
  __trailer += `,__h2="${__bsdata_hmac_v2}"`

  // - The development token is already present in the gated fetch URL. Carry an AK1-encrypted copy - \\
  // - into the full loader so v9 can bind this exact staged version to the server-side allowlist.   - \\
  if (__is_dev_bs) {
    __trailer += `,__dt="${_lua_escape(ak1_encrypt(params.dev_token as string, __cipher_key))}"`
  }

  // - Auth nodes use named trailer fields so slots 1..24 remain stable for deployed loaders. The     - \\
  // - dedicated signature binds the exact live, unavailable, and compatibility values without       - \\
  // - changing the legacy slot-21 HMAC. New loaders require this signature before applying a seed;   - \\
  // - older loaders ignore these fields and continue through /server/sync.                            - \\
  const __nd   = (params.auth_nodes ?? []).filter(n => typeof n === 'string' && n.length > 0).join(',')
  const __ndf  = (params.auth_nodes_drained ?? []).filter(n => typeof n === 'string' && n.length > 0).join(',')
  const __ndc  = params.auth_nodes_contract ?? ''
  const __ndsg = createHmac('sha256', __master_key_buf)
    .update(`auth-nodes-v1\0${__ndc}\0${__nd}\0${__ndf}`)
    .digest('hex')
  __trailer += `,__nd="${_lua_escape(__nd)}"`
  __trailer += `,__ndf="${_lua_escape(__ndf)}"`
  __trailer += `,__ndc="${_lua_escape(__ndc)}"`
  __trailer += `,__nds="${__ndsg}"`

  const bsdata = [
    ...__bsdata_lua_repr,
    `"${__bsdata_hmac}"`,                              // - slot 21: bsdata HMAC; loader verifies in __validate_bsdata - \\
  ].join(',') + __trailer

  // - user keys are never embedded. SDK callers pass a private vararg; direct legacy callers are    - \\
  // - captured once from script_key and immediately cleared before the full loader is compiled.     - \\
  // - DEV: when a dev_token is passed (operator dev snippet via v4 ?dev=1&t=), the bootstrap fetches  - \\
  // - the custom-obf dev artifact (luaegisdev.luau, dev-flag + token gated) instead of the normal init. - \\

  // - one tag drives BOTH the on-disk cache filename and the ?v= pin below, so a build-loader       - \\
  // - rewrite moves them together. app_url stays in the hash: without it a dev and a prod server     - \\
  // - would collide on the same cache filename, and re-pointing base_url would not invalidate.       - \\
  const __artifact      = __served_artifact_identity()
  const __template_hash = createHash('sha1').update(__artifact.tag).update(app_url).digest('hex')

  // - ?v= partitions transport and executor caches at a build boundary. The route always resolves   - \\
  // - this URL to the latest promoted body, even when a stale v value is supplied. It never selects   - \\
  // - or revives a historical artifact.                                                               - \\
  const luaegisinit_url = __is_dev_bs
    ? app_url + '/scripts/v4/req/luaegisdev.luau?t=' + params.dev_token
    : app_url + '/scripts/v4/req/luaegisinit.luau?v=' + __template_hash.slice(0, 16)

  // - assemble final bootstrap lines - \\
  // - cache layout: __lgcache8/bsloader/<template_hash>.lua, with a flat-file fallback when the       - \\
  // - executor exposes read/write APIs but no folder API.                                             - \\
  // - file API (readfile/writefile/makefolder/isfolder) is resolved robustly: rawget(_G) first, then  - \\
  // - fall back to the script env via getfenv — so executors that inject these through __index        - \\
  // - (MacSploit etc.) still resolve them instead of silently no-op'ing the cache.                     - \\
  // - cache busting: bump the trailing number on __cache_root (__lgcache7 → __lgcache8) to invalidate  - \\
  // - every client cache (e.g. after a BOOTSTRAP_SECRET rotate that didn't change the template). PR-2  - \\
  // - bumped to __lgcache8 so every deployed loader fetches a fresh bootstrap pointing at              - \\
  // - loader.luaegis.net (was bound to luaegis.net in the previous build).                              - \\
  // - template_hash = sha1(served-artifact tag + app_url) is the filename → any build-loader rewrite    - \\
  // - of the artifact this env serves auto-invalidates every executor's cached copy.                     - \\
  // - v2 bumps the cache-root so a NEW (_7sync) bootstrap never hits an OLD on-disk cached loader  - \\
  // - that only reads `_bsdata0` (which would be nil → brick). Compiled generations are retained so - \\
  // - concurrent old/new launches cannot delete one another's usable cache.                         - \\
  const __cache_root = __v2 ? '__lgcache9' : '__lgcache8'
  const __cache_sub  = 'bsloader'

  // - per-build random variable names - \\
  const _vsc = _rv(), _vbx = _rv(), _vty = _rv(), _vpc = _rv(), _vls = _rv()
  const _vrf = _rv(), _vwf = _rv(), _vmf = _rv(), _vif = _rv()
  const _vcr = _rv(), _vcd = _rv(), _vcf = _rv()
  const _vck = _rv(), _vco = _rv(), _vsh = _rv()
  const _venv = _rv(), _vR = _rv(), _vn = _rv(), _vv = _rv()
  const _vix = _rv(), _vel = _rv(), _vip = _rv()
  const _vlgs = _rv(), _vfn = _rv(), _vfn2 = _rv(), _vr = _rv(), _vgm = _rv(), _vhg = _rv()
  const _vfnt = _rv(), _vstt = _rv()
  const _vmk = _rv(), _veu = _rv(), _vdu = _rv(), _vi = _rv()
  const _vuk = _rv(), _vpk = _rv(), _vkn = _rv(), _vke = _rv(), _vkc = _rv()
  const _vhi = _rv()
  const _jv   = Array.from({ length: 9 }, () => _rv())

  // - XOR-encode the URL with a random per-build 8-byte mask - \\
  const _url_mask  = Array.from(randomBytes(8))
  const _url_bytes = Array.from(Buffer.from(luaegisinit_url, 'utf-8'))
  const _url_enc   = _url_bytes.map((b, i) => b ^ _url_mask[i % _url_mask.length])

  // - char-encode all other string literals - \\
  const _cc = (s: string) => Array.from(s).map(c => c.charCodeAt(0)).join(',')
  const __handoff_invoke = `local ${_vhi}=function(f,a)local b=${_vty}(a)==${_vstt} and string.sub(a,1,4)=="LH2.";local g,n,bs=nil,nil,((${_vty}(_7sync)=="table" and _7sync) or (${_vty}(_bsdata0)=="table" and _bsdata0));local function s(e,k,v)if ${_vty}(e)=="table" then ${_vpc}(rawset,e,k,v) end end;if b then local ok,v=${_vpc}(function()return game:GetService("HttpService"):GenerateGUID(false)end);if ok and ${_vty}(v)==${_vstt} then v=string.lower(string.gsub(v,"-",""));if #v==32 and not string.find(v,"[^0-9a-f]") then n="__lh_"..v end end;if not n then local q={};for i=1,32 do q[i]=string.format("%x",math.random(0,15)) end;n="__lh_"..table.concat(q) end;s(bs,"__lhn",n);s(_G,n,a);if ${_vty}(getgenv)==${_vfnt} then local o,e=${_vpc}(getgenv);if o then g=e;s(g,n,a) end end end;local o,r;if b then o,r=${_vpc}(f) else o,r=${_vpc}(f,a) end;if b then s(_G,n,nil);s(g,n,nil);if ${_vty}(bs)=="table" and rawget(bs,"__lhn")==n then s(bs,"__lhn",nil) end end;if not o then error(r,0) end;return r end`

  // - capture one private entry key, or bridge one legacy script_key value when no argument exists.  - \\
  // - every readable environment is cleared regardless of which source won, minimizing plaintext     - \\
  // - lifetime while keeping old direct-loader snippets compatible.                                   - \\
  const __key_capture = [
    `local ${_vuk}=select(1,...)`,
    `local ${_vkn}=string.char(${_cc('script_key')})`,
    `local ${_vke}=function(e) if type(e)~="table" then return nil end;local o,v=pcall(function()return rawget(e,${_vkn})end);if o and type(v)=="string" and #v>0 then return v end;return nil end`,
    `if ${_vuk}==nil then ${_vuk}=${_vke}(_G) end`,
    `if ${_vuk}==nil and type(getgenv)=="function" then local o,e=pcall(getgenv);if o then ${_vuk}=${_vke}(e) end end`,
    `if ${_vuk}==nil and type(getfenv)=="function" then local o,e=pcall(getfenv,0);if o then ${_vuk}=${_vke}(e) end;if ${_vuk}==nil then o,e=pcall(getfenv,1);if o then ${_vuk}=${_vke}(e) end end end`,
    `if ${_vuk}==nil and type(getrenv)=="function" then local o,e=pcall(getrenv);if o then ${_vuk}=${_vke}(e) end end`,
    `if ${_vuk}==nil and type(getsenv)=="function" then local o,e=pcall(getsenv);if o then ${_vuk}=${_vke}(e) end end`,
    `if ${_vuk}==nil then local o,v=pcall(function()return script_key end);if o and type(v)=="string" and #v>0 then ${_vuk}=v end end`,
    `local ${_vkc}=function(e) if type(e)=="table" then pcall(rawset,e,${_vkn},nil) end end`,
    `${_vkc}(_G)`,
    `if type(getgenv)=="function" then local o,e=pcall(getgenv);if o then ${_vkc}(e) end end`,
    `if type(getfenv)=="function" then local o,e=pcall(getfenv,0);if o then ${_vkc}(e) end;o,e=pcall(getfenv,1);if o then ${_vkc}(e) end end`,
    `if type(getrenv)=="function" then local o,e=pcall(getrenv);if o then ${_vkc}(e) end end`,
    `if type(getsenv)=="function" then local o,e=pcall(getsenv);if o then ${_vkc}(e) end end`,
    `pcall(function()script_key=nil end)`,
  ].join(';')

  // - body statements — all joined with ; onto one line - \\
  const body: string[] = [
    `local ${_vpk}=select(1,...)`,
    // stdlib aliases
    `local ${_vsc}=string.char`,
    `local ${_vbx}=bit32.bxor`,
    `local ${_vty},${_vpc},${_vls}=type,pcall,loadstring`,
    // type-string constants
    `local ${_vfnt}=${_vsc}(${_cc('function')})`,
    `local ${_vstt}=${_vsc}(${_cc('string')})`,
    __handoff_invoke,
    // junk
    `local ${_jv[0]}=${_vty}(nil)`,
    `local ${_jv[1]}=math.abs(0x0)`,
    `local ${_jv[2]}=select("#",...)`,
    `local ${_jv[3]}=(function()local x=0x0;x=x+0x1;return x-0x1 end)()`,
    // executor file API — rawget(_G) first (fast, hook-resistant); fall back to the script env via
    // getfenv so executors that inject these through __index (MacSploit, etc.) still resolve them.
    `local ${_venv}=(${_vty}(getfenv)==${_vfnt} and getfenv(1)) or _G`,
    `local ${_vR}=function(${_vn}) local ${_vv}=rawget(_G,${_vn});if ${_vty}(${_vv})~=${_vfnt} then ${_vpc}(function() ${_vv}=${_venv}[${_vn}] end) end;return ${_vv} end`,
    // Potassium uses the authoritative HTTPS artifact without touching its synchronous cache/hash APIs.
    `local ${_vix}=${_vR}(${_vsc}(${_cc('identifyexecutor')})) or ${_vR}(${_vsc}(${_cc('getexecutorname')}))`,
    `local ${_vel}="";if ${_vty}(${_vix})==${_vfnt} then ${_vpc}(function()local v=${_vix}();if ${_vty}(v)==${_vstt} then ${_vel}=v end end) end`,
    `local ${_vip}=string.find(string.lower(${_vel}),"potassium",1,true)~=nil`,
    `local ${_vrf},${_vwf},${_vmf},${_vif};if not ${_vip} then ${_vrf}=${_vR}(${_vsc}(${_cc('readfile')}));${_vwf}=${_vR}(${_vsc}(${_cc('writefile')}));${_vmf}=${_vR}(${_vsc}(${_cc('makefolder')}));${_vif}=${_vR}(${_vsc}(${_cc('isfolder')})) end`,
    // Native SHA-256 is required for disk-cache trust. Without it, fetch over authoritative HTTPS
    // and execute in memory; never persist bytes that cannot be verified on the next launch.
    `local ${_vsh}="${__artifact.sha256}"`,
    `local ${_vck}=function(${_vv}) if #${_vsh}~=64 then return nil end;local seen=false;local function cmp(v) if ${_vty}(v)~=${_vstt} then return nil end;local n=string.lower(v):gsub("^sha256:",""):gsub("%s","");if #n==32 then local h={};for i=1,#n do h[i]=string.format("%02x",string.byte(n,i)) end;n=table.concat(h) end;if #n==64 and not n:find("[^0-9a-f]") then seen=true;return n==${_vsh} end;return nil end;local function run(f,...) if ${_vty}(f)~=${_vfnt} then return false end;local ok,r=${_vpc}(f,...);return ok and cmp(r)==true end;local function check(c) return ${_vty}(c)=="table" and ${_vty}(c.hash)==${_vfnt} and (run(c.hash,${_vv},"sha256") or run(c.hash,"sha256",${_vv}) or run(c.hash,c,${_vv},"sha256") or run(c.hash,c,"sha256",${_vv})) end;local cr,syn,crypto,direct;${_vpc}(function()syn=rawget(_G,"syn") or ${_venv}["syn"];cr=rawget(_G,"crypt") or ${_venv}["crypt"] or (${_vty}(syn)=="table" and syn.crypt);crypto=rawget(_G,"crypto") or ${_venv}["crypto"];direct=rawget(_G,"sha256") or ${_venv}["sha256"] end);if check(cr) or check(crypto) or run(direct,${_vv}) then return true end;return seen and false or nil end`,
    // XOR-decode URL at runtime
    `local ${_vmk}={${_url_mask.join(',')}}`,
    `local ${_veu}={${_url_enc.join(',')}}`,
    `local ${_vdu}={}`,
    `for ${_vi}=1,#${_veu} do ${_vdu}[${_vi}]=${_vbx}(${_veu}[${_vi}],${_vmk}[((${_vi}-1)%#${_vmk})+1]) end`,
    // cache path: __lgcache7/bsloader/<hash>.lua  (folder layout, char-encoded)
    `local ${_vcr}=${_vsc}(${_cc(__cache_root)})`,
    `local ${_vcd}=${_vcr}.."/"..${_vsc}(${_cc(__cache_sub)})`,
    `local ${_vcf};if ${_vty}(${_vmf})==${_vfnt} then ${_vcf}=${_vcd}.."/".."${__template_hash}"..${_vsc}(${_cc('.lua')}) else ${_vcf}=${_vcr}.."_".."${__template_hash}"..${_vsc}(${_cc('.lua')}) end`,
    // more junk
    `local ${_jv[4]}=${_vty}(${_vcf})`,
    `local ${_jv[5]}=math.floor(0x0)`,
    // cache hit
    `local ${_vlgs}`,
    `if not ${_vip} and ${_vty}(${_vrf})==${_vfnt} then ${_vpc}(function()${_vlgs}=${_vrf}(${_vcf})end) end`,
    `if ${_vlgs} and #${_vlgs}>0x7D0 and #${_vlgs}<0x200000 and ${_vck}(${_vlgs})==true then local ${_vfn};${_vpc}(function()${_vfn}=${_vls}(${_vlgs})end);if ${_vty}(${_vfn})==${_vfnt} then return ${_vhi}(${_vfn},${_vpk}) end end`,
    // folder creation: make __lgcache7 then __lgcache7/bsloader (parent first). if isfolder is absent
    // just makefolder unconditionally — pcall swallows "already exists".
    `if not ${_vip} and ${_vty}(${_vmf})==${_vfnt} then if ${_vty}(${_vif})==${_vfnt} then if not ${_vif}(${_vcr}) then ${_vpc}(${_vmf},${_vcr}) end;if not ${_vif}(${_vcd}) then ${_vpc}(${_vmf},${_vcd}) end else ${_vpc}(${_vmf},${_vcr});${_vpc}(${_vmf},${_vcd}) end end`,
    // fetch + run (writefile into __lgcache7/bsloader/)
    `local ${_jv[7]}=math.floor(0x0)`,
    `local ${_vgm}=game`,
    `local ${_vhg}=${_vgm}.HttpGet`,
    `local ${_vr}`,
    `${_vpc}(function()${_vr}=${_vhg}(${_vgm},${_vsc}(table.unpack(${_vdu})))end)`,
    `local ${_jv[8]}=${_vty}(${_vr})`,
    // Compile before promotion so a truncated fetch never replaces a usable workspace generation.
    `if ${_vty}(${_vr})==${_vstt} and #${_vr}>0x7D0 and #${_vr}<0x200000 then local ${_vco};if not ${_vip} then ${_vco}=${_vck}(${_vr}) end;if ${_vco}==false then error(${_vsc}(${_cc('[ae] init integrity failed')})) end;local ${_vfn2};${_vpc}(function()${_vfn2}=${_vls}(${_vr})end);if ${_vty}(${_vfn2})==${_vfnt} then if ${_vco}==true and ${_vty}(${_vwf})==${_vfnt} then ${_vpc}(${_vwf},${_vcf},${_vr}) end;return ${_vhi}(${_vfn2},${_vpk}) end end`,
    // error
    `error(${_vsc}(${_cc('[ae] init load failed')}))`,
  ]

  // - DEV bootstrap body: minimal fetch-and-run, NO on-disk cache — so each dev execute pulls the      - \\
  // - freshly rebuilt dev artifact (the operator iterates on Luraph options and must never hit a stale  - \\
  // - cached copy, AND the dev fetch must not share the prod cache file). mirrors the existing fetch    - \\
  // - path's invocation so the init runs identically.                                                   - \\
  const __dev_body: string[] = [
    `local ${_vpk}=select(1,...)`,
    `local ${_vsc}=string.char`,
    `local ${_vbx}=bit32.bxor`,
    `local ${_vty},${_vpc},${_vls}=type,pcall,loadstring`,
    `local ${_vfnt}=${_vsc}(${_cc('function')})`,
    `local ${_vstt}=${_vsc}(${_cc('string')})`,
    __handoff_invoke,
    `local ${_vmk}={${_url_mask.join(',')}}`,
    `local ${_veu}={${_url_enc.join(',')}}`,
    `local ${_vdu}={}`,
    `for ${_vi}=1,#${_veu} do ${_vdu}[${_vi}]=${_vbx}(${_veu}[${_vi}],${_vmk}[((${_vi}-1)%#${_vmk})+1]) end`,
    `local ${_vgm}=game`,
    `local ${_vhg}=${_vgm}.HttpGet`,
    `local ${_vr}`,
    `${_vpc}(function()${_vr}=${_vhg}(${_vgm},${_vsc}(table.unpack(${_vdu})))end)`,
    `if ${_vty}(${_vr})==${_vstt} and #${_vr}>0x7D0 then local ${_vfn2};${_vpc}(function()${_vfn2}=${_vls}(${_vr})end);if ${_vty}(${_vfn2})==${_vfnt} then return ${_vhi}(${_vfn2},${_vpk}) end end`,
    `error(${_vsc}(${_cc('[ae] dev init load failed')}))`,
  ]

  // - line 1: bsdata; line 2: entire body as one line inside a closure - \\
  // - v2 renames the global table `_bsdata0`→`_7sync` (loader reads both via dual-name forward-compat). - \\
  const __body_lines = __is_dev_bs ? __dev_body : body
  const __tbl_name   = __v2 ? '_7sync' : '_bsdata0'
  return `${__tbl_name}={${bsdata}};\n${__key_capture};return (function(...)${__body_lines.join(';')} end)(${_vuk})`

}
