// - loader patch utility — reads template, fills config, inserts script fetch payload - \\

import { readFileSync }          from 'fs'
import { randomBytes, createHmac } from 'node:crypto'
import { join }                  from 'path'
import * as env                  from '@/lib/env'

// - template is in core/loader/ relative to project root (process.cwd()) - \\
const __template_path = join(process.cwd(), 'core', 'loader', 'loader.template.lua')

// - exact patch marker used in the template - \\
const __patch_marker = `    --[[
    PATCH SCRIPT HERE
    ]]`

/**
 * @description read the loader template from disk
 * @returns {string} raw template source
 */
function _read_template(): string {

  return readFileSync(__template_path, 'utf-8')

}

/**
 * @description generate a random 16-byte mask for key obfuscation
 * @returns {number[]} 16 random bytes
 */
function _random_mask(): number[] {

  const mask: number[] = []
  for (let i = 0; i < 16; i++) mask.push(Math.floor(Math.random() * 256))
  return mask

}

/**
 * @description XOR-encode a key string against a cyclic mask
 * @param {string}   key  - raw 32-char key
 * @param {number[]} mask - cyclic XOR mask
 * @returns {number[]} encoded byte array
 */
function _encode_key(key: string, mask: number[]): number[] {

  const enc   = new TextEncoder()
  const bytes = enc.encode(key)
  return Array.from(bytes).map((b, i) => b ^ mask[i % mask.length])

}

/**
 * @description build the per-user Lua credentials block injected at the top of the loader.
 *   key is never stored as plain text — encoded as XOR bytes, decoded at runtime.
 *   mask is unique per download even for the same key.
 *
 * @param {string} user_key - raw 32-char user key
 * @returns {string} lua source fragment (1 line, no newline at end)
 */
function _build_creds_block(user_key: string): string {

  const mask    = _random_mask()
  const encoded = _encode_key(user_key, mask)

  const mask_str    = mask.join(',')
  const encoded_str = encoded.join(',')

  // - _c = {m=mask, k=encoded_key}; _dk = decode function; injected before lua_aegis table - \\
  return [
    `-- - per-user credentials — do not share this file - \\`,
    `local _c={m={${mask_str}},k={${encoded_str}}}`,
    `local function _dk() local r={} for i=1,#_c.k do r[i]=string.char(bit32.bxor(_c.k[i],_c.m[((i-1)%#_c.m)+1])) end return table.concat(r) end`,
  ].join('\n')

}

/**
 * @description generate a random 32-char alphanumeric key for FFA sessions.
 *   used when build_loader is called without user_key (ffa_mode scripts).
 * @returns {string} 32-char random key
 */
function _random_ffa_key(): string {

  const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const bytes   = randomBytes(32)
  return Array.from(bytes).map(b => charset[b % charset.length]).join('')

}

/**
 * @description generate a ready-to-distribute loader .lua by patching the template:
 *   1. injects per-user XOR-encoded credentials at the top (if user_key given)
 *   2. fills the config block (base_url, script_uuid, version, heartbeat_interval)
 *   3. replaces PATCH SCRIPT HERE with runtime fetch-and-execute block
 *   4. entry-point call uses _dk() to recover key — no plain-text key in file
 *
 * @param {object}  params
 * @param {string}  params.script_uuid        - UUID of the script row
 * @param {string}  params.version            - script version string e.g. "0001"
 * @param {string}  params.base_url           - public app URL e.g. "https://app.example.com"
 * @param {number}  params.heartbeat_interval - seconds between heartbeats
 * @param {string}  [params.user_key]         - 32-char key to XOR-embed in entry point (direct download only)
 * @param {boolean} [params.use_vararg]       - if true: no key embed, loader receives key via vararg from bootstrap
 * @returns {string} patched lua source ready for download
 */
export function build_loader(params: {
  script_uuid        : string
  version            : string
  base_url           : string
  heartbeat_interval : number
  user_key          ?: string
  use_vararg        ?: boolean
}): string {

  const { script_uuid, version, base_url, heartbeat_interval } = params

  // - use_vararg: key comes from bootstrap vararg at runtime — do not embed in this file - \\
  // - default  : embed XOR-encoded key in entry point (for direct download loaders) - \\
  const user_key = params.use_vararg ? undefined : (params.user_key ?? _random_ffa_key())

  let src = _read_template()

  // - inject per-user credentials block before "local lua_aegis = {}" - \\
  if (user_key) {
    const creds_block = _build_creds_block(user_key)
    src = src.replace(
      /^(--@ lua-aegis loader .+\n\nlocal lua_aegis)/m,
      `${creds_block}\n\n$1`,
    )
  }

  // - patch config block. base_url uses an explicit placeholder (`__AEGIS_BASE_URL__`) so the     - \\
  // - replace is unambiguous AND so the template can't accidentally fall back to _bsdata0[14]      - \\
  // - (which would let an attacker MITM all traffic by overriding the global before our chunk runs). - \\
  // - JSON.stringify-style escape of the URL keeps things sane if it ever contains a single quote. - \\
  if (!src.includes('__AEGIS_BASE_URL__')) {
    throw new Error('loader template missing __AEGIS_BASE_URL__ placeholder — refusing to serve a loader without a baked-in base_url')
  }
  src = src.replace(
    /__AEGIS_BASE_URL__/g,
    base_url.replace(/'/g, "\\'"),
  )

  // - v9: bsdata HMAC master key. shared across all loaders served by any path; derived from        - \\
  // - BOOTSTRAP_SECRET via the same 'bsdata-master-v1' tag the luaegisinit.luau route + the           - \\
  // - build_bootstrap signer use. ensures any combination of (loader render path, bsdata signer path) - \\
  // - resolves to the same key material end-to-end.                                                    - \\
  if (!src.includes('__AEGIS_BSDATA_HMAC_KEY__')) {
    throw new Error('loader template missing __AEGIS_BSDATA_HMAC_KEY__ placeholder — refusing to serve an unverifiable loader')
  }
  const __bs_secret = env.req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const __master    = createHmac('sha256', __bs_secret).update('bsdata-master-v1').digest('hex')
  src = src.replace(/__AEGIS_BSDATA_HMAC_KEY__/g, __master)
  // - v2 slot cipher key (same derivation family, tag 'bsdata-cipher-v1'). baked hex; the loader      - \\
  // - hex-decodes it to the raw 32 bytes build_bootstrap keys the slot keystream with.                - \\
  if (!src.includes('__AEGIS_BSDATA_CIPHER_KEY__')) {
    throw new Error('loader template missing __AEGIS_BSDATA_CIPHER_KEY__ placeholder — refusing to serve a loader without the v2 slot cipher key')
  }
  const __cipher    = createHmac('sha256', __bs_secret).update('bsdata-cipher-v1').digest('hex')
  src = src.replace(/__AEGIS_BSDATA_CIPHER_KEY__/g, __cipher)
  if (!src.includes('__AEGIS_SDK_HANDOFF_CIPHER_KEY__') || !src.includes('__AEGIS_SDK_HANDOFF_MAC_KEY__')) {
    throw new Error('loader template missing SDK handoff key placeholders')
  }
  const __handoff_cipher = createHmac('sha256', __bs_secret).update('sdk-loader-handoff-cipher-v2').digest('hex')
  const __handoff_mac    = createHmac('sha256', __bs_secret).update('sdk-loader-handoff-mac-v2').digest('hex')
  src = src
    .replace(/__AEGIS_SDK_HANDOFF_CIPHER_KEY__/g, __handoff_cipher)
    .replace(/__AEGIS_SDK_HANDOFF_MAC_KEY__/g, __handoff_mac)
  // - v8 path: substitute loader_version with 0 so template renders without errors. v8 is deprecated - \\
  // - (Sunset header injected in middleware.ts) and does not participate in the version gate.          - \\
  src = src.replace(/__AEGIS_LOADER_VERSION__/g, '0')
  src = src.replace(
    /script_uuid\s*=\s*'[^']*'/,
    `script_uuid        = '${script_uuid}'`,
  )
  src = src.replace(
    /version\s*=\s*'[^']*'/,
    `version            = '${version}'`,
  )
  src = src.replace(
    /heartbeat_interval\s*=\s*\d+/,
    `heartbeat_interval = ${heartbeat_interval}`,
  )

  // - patch header comment version - \\
  src = src.replace(
    /--@ lua-aegis loader v[\d.]+/,
    `--@ lua-aegis loader v${version}`,
  )

  // - patch PATCH SCRIPT HERE with cdn blob decrypt + execute or legacy script fetch - \\
  const script_block = params.use_vararg
    ? [
        `    -- - step 3.5: decrypt cdn blob with cdn_key derived by /start - \\`,
        `    local __script_src = lua_aegis.ak1.decrypt(__cdn_blob, __cdn_key)`,
        `    if not __script_src then`,
        `        warn('[aegis] cdn_decrypt: failed')`,
        `        lua_aegis.security.kick('Script Error', 'Failed to load script. Please re-execute.') ; return`,
        `    end`,
        `    -- - pass __cdn_key as proof token: wrapper validates checksum before allowing exec - \\`,
        `    local __script_fn, __script_fn_err = stdlib.loadstring(__script_src)`,
        `    if type(__script_fn) ~= 'function' then`,
        `        warn('[aegis] loadstring: ' .. stdlib.tostring(__script_fn_err))`,
        `        lua_aegis.security.kick('Script Error', 'Execution failed. Please re-execute.') ; return`,
        `    end`,
        `    local __script_ok, __script_err = stdlib.pcall(__script_fn, __cdn_key)`,
        `    if not __script_ok then`,
        `        warn('[aegis] exec: ' .. stdlib.tostring(__script_err))`,
        `        lua_aegis.security.kick('Script Error', 'Execution failed. Please re-execute.') ; return`,
        `    end`,
      ].join('\n')
    : [
        `    -- - step 3.5: fetch encrypted script payload from server - \\`,
        `    local __payload, __payload_err = lua_aegis.http.get_encrypted(`,
        `        config.base_url .. '/api/v8/script/' .. session_id,`,
        `        user_key`,
        `    )`,
        `    if not __payload or not __payload.src then`,
        `        warn('[aegis] script: ' .. stdlib.tostring(__payload_err or 'payload_invalid'))`,
        `        lua_aegis.security.kick('Script Error', 'Failed to load script. Please re-execute.') ; return`,
        `    end`,
        `    local __script_fn, __script_fn_err = stdlib.loadstring(__payload.src)`,
        `    if type(__script_fn) ~= 'function' then`,
        `        warn('[aegis] loadstring: ' .. stdlib.tostring(__script_fn_err))`,
        `        lua_aegis.security.kick('Script Error', 'Execution failed. Please re-execute.') ; return`,
        `    end`,
        `    local __script_ok, __script_err = stdlib.pcall(__script_fn)`,
        `    if not __script_ok then`,
        `        warn('[aegis] exec: ' .. stdlib.tostring(__script_err))`,
        `        lua_aegis.security.kick('Script Error', 'Execution failed. Please re-execute.') ; return`,
        `    end`,
      ].join('\n')

  src = src.replace(__patch_marker, script_block)

  // - patch entry point: use _dk() if key embedded, else leave __user_key vararg - \\
  if (user_key) {
    src = src.replace(
      /lua_aegis\.bootstrapper\.run\(__user_key\)/,
      `lua_aegis.bootstrapper.run(_dk())`,
    )
  }

  return src

}
