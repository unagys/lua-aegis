// - luraph obfuscation client wrapper. wraps the official `luraph` npm package with: lazy        - \\
// - singleton init, env-driven feature flag, sensible defaults, soft-fail (never throws — returns - \\
// - { ok: false } on any error so the calling controller can fall back to the un-obfuscated wrap). - \\
// -                                                                                                  - \\
// - flow:                                                                                             - \\
// -   getNodes() → pick recommended (or LURAPH_NODE_ID override)                                       - \\
// -     ↓                                                                                                - \\
// -   createNewJob(node, script, file_name, options=profile_options, useTokens=false, enforceSettings=loader_only) - \\
// -     ↓                                                                                                       - \\
// -   getJobStatus(jobId) — blocks up to 60s, retried up to 2× (total ≤ 2 min)                                   - \\
// -     ↓                                                                                                         - \\
// -   downloadResult(jobId) → return { data: obfuscated_lua }                                                      - \\
// -                                                                                                                  - \\
// - WHY explicit options:                                                                                              - \\
// -   wrap_script_static produces a chunk that does dynamic env injection via `setfenv(1, ...)` and reads cdn_key       - \\
// -   from `...` (varargs). luraph's default node options trend towards static-env optimizations that BREAK this.        - \\
// -   the API also emits "setting missing" warnings when options aren't supplied. we explicitly pin values that:          - \\
// -     - keep dynamic env / setfenv working           → STATIC_ENVIRONMENT=false, HARDCODE_GLOBALS=false                   - \\
// -     - target Roblox Luau                           → TARGET_VERSION="Luau" (or "LuaU" depending on node)                - \\
// -     - skip Roblox-incompatible features            → ENABLE_FFI_LIBRARY=false                                            - \\
// -     - keep our anti-tamper checks working          → USE_DEBUG_LIBRARY=true                                                - \\
// -                                                                                                                              - \\
// - DROPDOWN values (TARGET_VERSION, OPTIMIZATION_LEVEL) can vary by node revision. if a value below is rejected by the API,    - \\
// - run `npx tsx scripts/inspect_luraph_node.ts` to dump the node's exact `choices` list, then override via LURAPH_OPTIONS env. - \\
// -                                                                                                                                - \\
// - per-call overrides: set LURAPH_OPTIONS to a JSON object — values are merged on top of __default_options.                         - \\

import { Luraph } from 'luraph'
import type { LuraphOptionList, LuraphOptionValue } from 'luraph'
import { randomBytes }       from 'node:crypto'
import { __branding }        from '@core/loader/branding'
import { ak1_encrypt_b64 }   from '@core/crypto/ak1'
import { derive_inner_key }  from '@core/crypto/derive_key'

// - format-2 (server per-session re-key, audit C1). when on, obfuscate_and_store inner-encrypts the - \\
// - branded Luraph blob with a per-build inner key IK before R2 upload, and tags the row obf_format=2 - \\
// - + obf_build=<bt>. the server derives IK from obf_build at /start and re-keys per session; the     - \\
// - loader never sees IK. OFF (default) = legacy format-1 (blob stored as-is, cdn_key-decrypted).     - \\
// - flag-gated so format-2 only starts AFTER the new loader is live on the VPS (rollout FASE 4).       - \\
function __is_format2_enabled(): boolean {

  return process.env.LUA_AEGIS_OBF_FORMAT2 === '1'

}

// - lazy-loaded heavy imports. R2 + DAL transitively import @/lib/env which validates Supabase /     - \\
// - JWT / etc env vars at module load and throws if missing. CLI scripts (build_loader.ts) only call - \\
// - obfuscate_lua and don't need R2/DAL — keeping these top-level would block them with env errors.   - \\
type R2_module = typeof import('@core/storage/r2')
type DAL_module = typeof import('@core/database/dal/projects')

let __r2_mod : R2_module  | null = null
let __dal_mod: DAL_module | null = null

async function __get_r2_mod(): Promise<R2_module> {
  if (!__r2_mod) __r2_mod = await import('@core/storage/r2')
  return __r2_mod
}
async function __get_dal_mod(): Promise<DAL_module> {
  if (!__dal_mod) __dal_mod = await import('@core/database/dal/projects')
  return __dal_mod
}

// !!! DEFAULT OPTIONS !!! \\
// - tuned for: Roblox executor target + dynamic-env wrapper compatibility + reasonable strength.          - \\
// - exact DROPDOWN values verified against the dashboard. flip via LURAPH_OPTIONS env var (JSON).          - \\
// -                                                                                                         - \\
// - per-option reasoning:                                                                                    - \\
// -                                                                                                           - \\
// -   TARGET_VERSION = 'Luau' — confirmed working across the executors we support, including Delta        - \\
// -     which crashed on the prior 'Roblox' target. Luraph emits this warning every build:                  - \\
// -       "ENABLE_COMPATIBILITY_MODE setting cannot be applied because of unmet setting dependencies"       - \\
// -     compat_mode silently drops because it depends on a 'Roblox' target. that's acceptable: empirical    - \\
// -     testing shows Luau-target output runs on every executor we care about without the compat guards.    - \\
// -     trade-off: output is smaller (~244 KB vs ~307 KB at Roblox+compat_mode) and Luraph no longer        - \\
// -     pre-resolves Roblox globals (game/task/workspace) during AST — they get dynamic runtime lookup       - \\
// -     instead. history: PR #29 tried 'Lua 5.1' and crashed every executor; PR #32 reverted to 'Roblox';   - \\
// -     subsequent Delta reports led to 'Luau' as the working baseline.                                       - \\
// -     valid TARGET_VERSION choices (from `npx tsx scripts/inspect_luraph_node.ts`):                          - \\
// -       ['Roblox','FiveM','Luau','LuaJIT','Lua 5.4','Lua 5.3','Lua 5.2','Lua 5.1', ...other games]           - \\
// -     if a future executor breaks, the diagnostic order is: (1) verify CF cache fresh, (2) drop              - \\
// -     OPTIMIZATION_LEVEL one step, (3) only as last resort revisit TARGET_VERSION.                            - \\
// -                                                                                                              - \\
// -   STATIC_ENVIRONMENT = false — CRITICAL. our wrapper does setfenv(1, ...) at runtime. setting this to true   - \\
// -     lets Luraph assume env is fixed at obfuscation time and bake env-related lookups into bytecode →         - \\
// -     runtime setfenv becomes a no-op or undefined behavior. previously suspected freeze cause.                 - \\
// -                                                                                                                 - \\
// -   HARDCODE_GLOBALS = false — CRITICAL for the same reason. Luraph would inline _G.type / _G.print etc. at       - \\
// -     obfuscation time. env injection would break for user code expecting access to cdn_key by name.               - \\
// -                                                                                                                    - \\
// -   ENABLE_FFI_LIBRARY = false — Roblox executors don't expose FFI. enabling adds dead code to the VM.               - \\
// -                                                                                                                      - \\
// -   ENABLE_COMPATIBILITY_MODE = false — off by request. it only applies under a 'Roblox' target anyway; with        - \\
// -     TARGET_VERSION='Luau' Luraph silently drops it (the "unmet setting dependencies" warning above), so this just  - \\
// -     makes the disabled state explicit. flip back via LURAPH_OPTIONS if a future executor needs the compat guards.   - \\
// -                                                                                                                        - \\
// -   ENABLE_GC_FIXES = false — keep the verified cross-executor baseline; opt in only after canarying.                    - \\
// -                                                                                                                          - \\
// -   INTENSE_VM_STRUCTURE = true — preserve the stronger customer-script default. The loader-only profile disables it.     - \\
// -                                                                                                                            - \\
// -   VM_COMPRESSION = false — avoids a runtime decompression step; network size is not the dominant cost.                    - \\
// -                                                                                                                              - \\
// -   DISABLE_LINE_INFORMATION = true — strip line numbers from bytecode. anti-debug. small size win.                            - \\
// -                                                                                                                                - \\
// -   USE_DEBUG_LIBRARY = true — KEEP. our wrapper does NOT use debug.*, but Roblox user scripts often do. disabling              - \\
// -     would break a chunk of legitimate scripts (e.g. `debug.traceback` for stack dumps).                                        - \\
// -                                                                                                                                  - \\
// -   SMALL_INTEGERS = false — Roblox uses doubles for all numbers (no separate int type). enabling would cause                      - \\
// -     mis-representation of large constants.                                                                                        - \\
// -                                                                                                                                    - \\
// -   OPTIMIZATION_LEVEL = 'Level 3' — verified Luau-target runtime profile with dynamic-env safeguards kept off.                      - \\
const __default_options: LuraphOptionList = {

  TARGET_VERSION           : 'Luau',

  // - dynamic-env compatibility (CRITICAL for our wrapper) - \\
  STATIC_ENVIRONMENT       : false,
  HARDCODE_GLOBALS         : false,

  // - Roblox compat - \\
  ENABLE_FFI_LIBRARY       : false,
  ENABLE_COMPATIBILITY_MODE: false,
  ENABLE_GC_FIXES          : false,

  // - obfuscation strength - \\
  // - Customer scripts keep the stronger historical VM shape. The shared bootstrap uses a separate - \\
  // - balanced profile below because every user pays its startup cost on every loader execution.    - \\
  INTENSE_VM_STRUCTURE     : true,
  // - Compression only changes wire size, not protection strength. Keeping it off avoids a runtime - \\
  // - decompression step for both profiles; the tradeoff is a larger encrypted blob on the wire.    - \\
  VM_COMPRESSION           : false,

  // - anti-debug - \\
  DISABLE_LINE_INFORMATION : true,
  USE_DEBUG_LIBRARY        : true,

  // - other - \\
  SMALL_INTEGERS           : false,

  // - Level 3 = max optimization (fastest runtime + codegen). CONFIRMED Delta-safe live on        - \\
  // - TARGET_VERSION='Luau' + Level 3. (history: an old 'Roblox'-target Level 3 build once failed  - \\
  // - Delta auth; the Luau baseline fixed it — NOT lowering the level.) safe with our wrapper      - \\
  // - because STATIC_ENVIRONMENT=false + HARDCODE_GLOBALS=false lock the optimizer out of          - \\
  // - assumptions that would break setfenv(1,...). choices: ["Level 1","Level 2","Level 3"];       - \\
  // - drop a step via LURAPH_OPTIONS only if a NEW executor reports compat issues.                  - \\
  OPTIMIZATION_LEVEL       : 'Level 3',

}

// - Loader-only profile: exact values were verified against the live main and beta node surfaces.  - \\
// - Intense is disabled to remove the measured bootstrap freeze. Level 1 avoids the runtime          - \\
// - integrity failures reproduced at Levels 2 and 3; customer-script jobs continue using the stronger - \\
// - __default_options unchanged. The strict build guard attests every field below.                   - \\
const __loader_options: LuraphOptionList = {

  TARGET_VERSION           : 'Luau',
  STATIC_ENVIRONMENT       : false,
  HARDCODE_GLOBALS         : false,
  ENABLE_FFI_LIBRARY       : false,
  ENABLE_COMPATIBILITY_MODE: false,
  ENABLE_GC_FIXES          : false,
  INTENSE_VM_STRUCTURE     : false,
  VM_COMPRESSION           : false,
  DISABLE_LINE_INFORMATION : true,
  USE_DEBUG_LIBRARY        : true,
  SMALL_INTEGERS           : false,
  OPTIMIZATION_LEVEL       : 'Level 1',

}

export type luraph_job_profile = 'script' | 'loader'

/**
 * @description merge the selected job profile with the LURAPH_OPTIONS env var (if set, JSON object).
 *   env var values WIN over defaults — lets ops override without code change.
 * @param {luraph_job_profile} profile
 * @returns {LuraphOptionList} effective options dict for createNewJob
 */
function __resolve_options(profile: luraph_job_profile): LuraphOptionList {

  const profile_options = profile === 'loader' ? __loader_options : __default_options
  const raw             = process.env.LURAPH_OPTIONS
  if (!raw) return { ...profile_options }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(raw)
  } catch {
    console.log('[ - LURAPH - ] LURAPH_OPTIONS is not valid JSON, using defaults only')
    return { ...profile_options }
  }

  if (typeof parsed !== 'object' || parsed === null) {
    console.log('[ - LURAPH - ] LURAPH_OPTIONS must be a JSON object, using defaults only')
    return { ...profile_options }
  }

  const merged: LuraphOptionList = { ...profile_options }
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === 'string' || typeof v === 'boolean') {
      merged[k] = v as LuraphOptionValue
    }
  }
  return merged

}

let __client: Luraph | null = null

function __get_client(): Luraph | null {

  if (__client) return __client

  const key = process.env.LURAPH_API_KEY
  if (!key) return null

  __client = new Luraph(key)
  return __client

}

/**
 * @description check whether luraph integration is enabled. requires both LURAPH_ENABLED=1 and
 *   LURAPH_API_KEY to be set. falsy if either is missing — calling code should treat obfuscation
 *   as opt-in and gracefully degrade to the un-obfuscated wrap when disabled.
 * @returns {boolean} true when both env vars are present and enabled
 */
export function is_luraph_enabled(): boolean {

  return process.env.LURAPH_ENABLED === '1' && Boolean(process.env.LURAPH_API_KEY)

}

// - one obfuscation option as advertised by a Luraph node (mirror of the SDK's LuraphOptionInfo shape). - \\
// - the dev-mode Luraph modal renders these dynamically: DROPDOWN → Select(choices), CHECKBOX → Switch,  - \\
// - tier badge (PREMIUM_ONLY), and dependency-driven enable/disable.                                     - \\
export interface luraph_node_option {
  name         : string
  description  : string
  tier         : string
  type         : string
  choices      : string[]
  required     : boolean
  dependencies?: Record<string, string[]>
}

export type luraph_nodes_result =
  | { ok: true ; recommendedId: string; options: Record<string, luraph_node_option>; defaults: LuraphOptionList }
  | { ok: false; error: string }

/**
 * @description fetch the recommended Luraph node's live option surface (the canonical list the dev-mode
 *   modal renders) plus our verified default option set for prefill. soft-fail (never throws).
 * @returns {Promise<luraph_nodes_result>}
 */
export async function get_luraph_node_options(): Promise<luraph_nodes_result> {

  if (!is_luraph_enabled()) return { ok: false, error: 'luraph_disabled' }

  const client = __get_client()
  if (!client) return { ok: false, error: 'luraph_no_api_key' }

  try {
    const { nodes, recommendedId } = await client.getNodes()
    const node_id = process.env.LURAPH_NODE_ID || recommendedId
    if (!node_id || !nodes[node_id]) return { ok: false, error: 'luraph_no_node' }
    const __node = nodes[node_id] as unknown as { options: Record<string, luraph_node_option> }
    return { ok: true, recommendedId: node_id, options: __node.options, defaults: { ...__loader_options } }
  } catch (e) {
    return { ok: false, error: (e as Error).message || 'luraph_exception' }
  }

}

export type obfuscate_result =
  | { ok: true ; data: string }
  | { ok: false; error: string }

// - coarse buckets for a luraph failure. capacity = the VM compiler ran out of registers for an   - \\
// - oversized/heavy chunk (deterministic, but lighter settings may fit it). content = the source   - \\
// - itself won't compile (syntax). transient = network / 5xx / server-side timeout (retry helps).   - \\
export type obfuscate_error_kind = 'capacity' | 'content' | 'transient'

/**
 * @description classify a raw luraph error string into a coarse category so callers can pick an
 *   accurate user message and decide whether retrying (or laddering down settings) is worthwhile.
 * @param {string} error - raw error string from obfuscate_lua / obfuscate_and_store
 * @returns {obfuscate_error_kind}
 */
export function classify_obfuscate_error(error: string): obfuscate_error_kind {

  const e = (error || '').toLowerCase()
  if (e.includes('too many registers') || e.includes('out of registers'))                 return 'capacity'
  if (e.includes('syntax') || e.includes('unexpected') || e.includes('expected ') ||
      e.includes('parse')  || e.includes('compiler error') || e.includes("'<eof>'"))       return 'content'
  return 'transient'

}

export type obfuscate_error_response_parts = { message: string; code: string; status: number }

/**
 * @description map an obfuscation failure to the user-facing message + envelope code + HTTP status.
 *   capacity / content failures are deterministic (the same upload fails again) so they surface as
 *   422 with actionable copy; transient failures stay 503 "try again". no vendor / mechanism names
 *   leak into the copy — only the product's own "obfuscate" vocabulary.
 * @param {string} error - raw error from obfuscate_and_store
 * @param {'create' | 'patch'} context - whether the script was being created or edited
 * @returns {obfuscate_error_response_parts}
 */
export function obfuscate_error_response(error: string, context: 'create' | 'patch'): obfuscate_error_response_parts {

  const __what = context === 'create' ? 'script was not saved' : 'your changes were not saved'

  switch (classify_obfuscate_error(error)) {
    case 'capacity':
      return {
        message: `Your script is too large or complex to obfuscate — ${__what}. Reduce its size or split it into smaller scripts, then try again.`,
        code   : 'OBFUSCATION_TOO_COMPLEX',
        status : 422,
      }
    case 'content':
      return {
        message: `Your script couldn't be obfuscated — ${__what}. Check it for syntax errors and try again.`,
        code   : 'OBFUSCATION_SCRIPT_INVALID',
        status : 422,
      }
    default:
      return {
        message: `Script obfuscation is temporarily unavailable — ${__what}. Please try again in a moment.`,
        code   : 'OBFUSCATION_UNAVAILABLE',
        status : 503,
      }
  }

}

/**
 * @description obfuscate a lua script via the luraph cloud API. soft-fail on any error: returns
 *   { ok: false, error } instead of throwing, so the caller can surface an accurate message
 *   (see classify_obfuscate_error / obfuscate_error_response) and never store plaintext. always
 *   runs at full strength — a script luraph can't compile is reported, not silently downgraded.
 *
 *   call this AFTER wrap_script_static + validate_wrapped — luraph operates on the wrapped output
 *   so the auth gate bytes also get obfuscated, making the gate harder to locate and patch out.
 *
 * @param {string} source     - lua source to obfuscate (typically wrap_script_static output)
 * @param {string} file_name  - up to 255 chars, used by luraph for log/diagnostic purposes
 * @param {luraph_job_profile} profile - loader jobs use the attested low-latency bootstrap profile
 * @returns {Promise<obfuscate_result>} obfuscated source on success, error string on failure
 */
export async function obfuscate_lua(
  source   : string,
  file_name: string,
  profile  : luraph_job_profile = 'script',
): Promise<obfuscate_result> {

  if (!is_luraph_enabled()) {
    return { ok: false, error: 'luraph_disabled' }
  }

  const client = __get_client()
  if (!client) return { ok: false, error: 'luraph_no_api_key' }

  try {

    const { nodes, recommendedId } = await client.getNodes()
    const node_id = process.env.LURAPH_NODE_ID || recommendedId
    if (!node_id || !nodes[node_id]) {
      return { ok: false, error: 'luraph_no_node' }
    }

    const options          = __resolve_options(profile)
    const enforce_settings = profile === 'loader'

    const { jobId } = await client.createNewJob(
      node_id,
      source,
      file_name,
      options,
      false,   // - useTokens — bill against subscription, not tokens - \\
      enforce_settings, // - loader jobs fail closed; customer-script jobs preserve node-default compatibility - \\
    )

    // - poll up to 2× (each getJobStatus blocks server-side until the job finishes, up to ~60s). a  - \\
    // - finished job returns success OR a hard compiler error; a "not finished" string means the    - \\
    // - server-side wait elapsed first — retry once more before giving up.                           - \\
    let last_error = 'luraph_timeout'
    for (let attempt = 0; attempt < 2; attempt++) {
      const status = await client.getJobStatus(jobId)
      if (status.success) {
        const { data } = await client.downloadResult(jobId)
        return { ok: true, data: typeof data === 'string' ? data : String(data) }
      }
      last_error   = status.error || 'unknown'
      const __wait = last_error.toLowerCase()
      if (__wait.indexOf('not finished') === -1 && __wait.indexOf('not yet finished') === -1) break
    }

    return { ok: false, error: last_error }

  } catch (e) {
    return { ok: false, error: (e as Error).message || 'luraph_exception' }
  }

}

export type obfuscate_store_result =
  | { ok: true ; key: string; size: number }
  | { ok: false; error: string }

export interface obfuscate_store_publish_options {
  expected_obfuscated_file_path: string
  injection_id                 : string
  versioned_publish            : true
}

/**
 * @description SYNCHRONOUS obfuscate-and-store. wraps obfuscate_lua + branding + R2 upload + DB
 *   update into one awaited call so the caller blocks until the obfuscated artifact exists. this is
 *   the fail-closed delivery guarantee: the un-obfuscated wrapped blob is NEVER uploaded to R2 — if
 *   luraph fails, this returns { ok: false } and the caller refuses to persist any deliverable, so
 *   the bucket only ever holds obfuscated code. on success only `obfuscated_file_path` is set; the
 *   raw + wrapped columns stay null (we don't store plaintext).
 *
 * @param {string} project_id    - script's owning project, used for the R2 key + tenant filter
 * @param {string} script_id     - DB id of the script row to update
 * @param {string} wrapped_text  - wrap_script_static output to feed into luraph
 * @param {object} [weave] - optional weave metadata stored with the artifact
 * @param {obfuscate_store_publish_options} [publish] - guarded immutable publish options
 * @returns {Promise<obfuscate_store_result>} the obfuscated R2 key + size, or an error string
 */
export async function obfuscate_and_store(
  project_id  : string,
  script_id   : string,
  wrapped_text: string,
  weave      ?: { obf_weave: boolean; weave_id: string | null; weave_local_uw?: boolean },
  publish    ?: obfuscate_store_publish_options,
): Promise<obfuscate_store_result> {

  const __started = Date.now()
  let __uploaded_key: string | null = null

  const obf = await obfuscate_lua(wrapped_text, `${script_id}.lua`)
  if (!obf.ok) {
    // - console.error (not log) so it survives next.config removeConsole and is visible in dev + prod - \\
    console.error(`[ - LURAPH SYNC - ] ${script_id} obfuscation failed (${Date.now() - __started}ms): ${obf.error}`)
    return { ok: false, error: obf.error }
  }

  try {
    // - prepend branding to the obfuscated output. luraph strips Lua comments during AST parsing,    - \\
    // - so any branding inside the input wrapped blob does NOT survive obfuscation; we re-prepend    - \\
    // - here so the served obfuscated blob carries the credit / copyright header.                    - \\
    const branded = __branding + obf.data

    // - FORMAT-2 (audit C1): inner-encrypt the branded blob with a per-build inner key IK before R2   - \\
    // - upload. IK = HMAC(BS_SECRET,'ikv1:'+uuid+':'+bt) — rotates per build, NEVER stored. the server - \\
    // - re-derives IK from obf_build at /start, decrypts, and re-keys per session; the loader never    - \\
    // - sees IK. flag OFF → legacy format-1 (blob stored as-is). req_secret_strict called HERE (not at - \\
    // - module load) because CLI build scripts import this module without the full env.                 - \\
    let __obf_format = 1
    let __obf_build : string | null = null
    let __store_buf = Buffer.from(branded, 'utf-8')
    if (__is_format2_enabled()) {
      const __secret = (await import('@/lib/env')).req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
      __obf_build    = Date.now().toString(36) + '-' + randomBytes(4).toString('hex')
      const __ik     = derive_inner_key(script_id, __obf_build, __secret)
      __store_buf    = Buffer.from(ak1_encrypt_b64(branded, __ik), 'utf-8')
      __obf_format   = 2
    }

    const obf_buf = __store_buf
    const __r2    = await __get_r2_mod()
    const __dal   = await __get_dal_mod()
    const obf_key = publish
      ? await __r2.upload_obfuscated_file_versioned(project_id, script_id, obf_buf)
      : await __r2.upload_obfuscated_file(project_id, script_id, obf_buf)
    __uploaded_key = obf_key
    // - bust the delivery hot-path cache for both deterministic and versioned publication paths. - \\
    __r2.invalidate_script_file(obf_key)
    // - obf_format + obf_build written ATOMICALLY with the path so the server never derives IK from a   - \\
    // - build tag that doesn't match the CORE blob in R2.                                                - \\
    await __dal.script_set_obfuscated_artifacts(script_id, project_id, {
      obfuscated_file_path: obf_key,
      obfuscated_file_size: obf_buf.length,
      obf_format          : __obf_format,
      obf_build           : __obf_build,
      obf_weave           : weave?.obf_weave      ?? false,
      weave_id            : weave?.weave_id       ?? null,
      weave_local_uw      : weave?.weave_local_uw ?? false,
      ...(publish ? { injection_id: publish.injection_id } : {}),
    }, publish ? { expected_obfuscated_file_path: publish.expected_obfuscated_file_path } : undefined)
    console.log(`[ - LURAPH SYNC - ] ${script_id} done (${Date.now() - __started}ms) → ${obf_key} [fmt${__obf_format}]`)
    return { ok: true, key: obf_key, size: obf_buf.length }
  } catch (e) {
    if (publish && __uploaded_key) {
      const __r2 = __r2_mod
      if (__r2) await __r2.delete_script_file(__uploaded_key).catch(() => {})
    }
    console.error(`[ - LURAPH SYNC - ] ${script_id} persist failed (${Date.now() - __started}ms): ${(e as Error).message}`)
    return { ok: false, error: (e as Error).message || 'persist_failed' }
  }

}
