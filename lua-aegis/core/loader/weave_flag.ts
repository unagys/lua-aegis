// - lightweight weave feature flag — kept SEPARATE from weave.ts so dashboard controllers can read   - \\
// - the flag without pulling in web-tree-sitter (the heavy WASM parser weave.ts imports).             - \\

/**
 * @description master flag for the constant-weave (C1.a) feature. OFF by default — uploads/re-obfusc-
 *   ations weave only when LUA_AEGIS_WEAVE=1 AND a loader new enough to thread W is deployed. mirrors
 *   the LUA_AEGIS_OBF_FORMAT2 rollout flag.
 * @returns {boolean} true when weaving is enabled
 */
export function weave_enabled(): boolean {

  return process.env.LUA_AEGIS_WEAVE === '1'

}

/**
 * @description rollout flag for the SECURE weave-decoder delivery (P0). when 1, woven uploads bind
 *   `__uw` as a main-chunk `local` (invisible to env-loggers, preserved through Luraph) instead of
 *   the legacy setfenv-inject that relied on the loader's leaky getgenv() publish. OFF by default —
 *   flip ON only for the canary re-upload, then stage. while OFF, the loader's getgenv publish is
 *   the live delivery; while ON, the local shadows it (bridge). mirrors weave_enabled().
 * @returns {boolean} true when secure local-__uw delivery is enabled for new woven uploads
 */
export function weave_local_uw_enabled(): boolean {

  return process.env.LUA_AEGIS_WEAVE_LOCAL_UW === '1'

}

/**
 * @description ENFORCE flag for constant-weave. when 1, an obfuscation whose source can't be woven
 *   (tree-sitter can't parse it cleanly) is REJECTED fail-closed instead of shipping an un-woven
 *   artifact — so no new script goes live without live-session literal binding. only meaningful when
 *   weave_enabled() is also on. OFF by default → legacy best-effort (un-parseable source ships
 *   un-woven + "Need Update"). NOTE: this gates the OBFUSCATE-TIME path only (create / re-upload).
 *   existing un-woven scripts are never touched — they're only re-evaluated when their owner
 *   re-uploads. LPH_-macro / backtick literals are per-literal skips (did_weave still true), so they
 *   are NOT rejected — only a genuinely un-parseable source is.
 * @returns {boolean} true when un-weaveable obfuscations must be rejected
 */
export function weave_required(): boolean {

  return process.env.LUA_AEGIS_WEAVE_REQUIRED === '1'

}

// - user-facing reject copy for weave_required. English-only, NO implementation details (no mention  - \\
// - of weave / tree-sitter / parser) — the owner just needs to know the upload was blocked + what to  - \\
// - do. one place so create + patch stay identical.                                                   - \\
export const __weave_required_reject_message =
  'This script could not be secured and was not published. Please check the script for syntax errors, then upload it again.'

/**
 * @description rollout flag for per-upload WRAPPER POLYMORPHISM. when 1, wrap_script_static shuffles
 *   the order-independent check pool (+ later idiom/junk transforms) per upload so each wrapper is
 *   structurally unique — defeats reverse-once-pattern-match-all. OFF by default → canonical
 *   (byte-identical to the legacy wrapper). every transform is semantically equivalent (kick-set
 *   frozen), so flipping this can never add a false-positive kick. mirrors weave_enabled().
 * @returns {boolean} true when per-upload wrapper polymorphism is enabled for new uploads
 */
export function wrap_poly_enabled(): boolean {

  return process.env.LUA_AEGIS_WRAP_POLY === '1'

}

/**
 * @description CANARY flag for the L8.5 wrapper check (getrawmetatable(_G) __index-hook detect). kept
 *   SEPARATE from wrap_poly so it can be canaried independently — it's the one new check with a
 *   residual FP caveat (a rare executor that ships a default _G metatable). OFF by default; only
 *   joins the pool when both this and wrap_poly are on. L6.5 (string-integrity) is unconditional
 *   under wrap_poly because it's spec-guaranteed safe.
 * @returns {boolean} true when L8.5 is enabled for new woven/polymorphic uploads
 */
export function wrap_l85_enabled(): boolean {

  return process.env.LUA_AEGIS_WRAP_L85 === '1'

}

/**
 * @description rollout flag for the v2 entry-loader bootstrap (build_bootstrap). when 1, the served
 *   stub emits the obfuscated form: table named `_7sync` (not `_bsdata0`), the plaintext-leaking
 *   slots (13 script_uuid / 14 app_url / 15 version / __script_name) as byte-arrays instead of quoted
 *   strings, and a bumped cache-root. OFF by default → byte-identical legacy stub. SAFE to flip ONLY
 *   after a dual-form-tolerant loader (reads `_bsdata0`/`_7sync` + decodes byte-arrays) is LIVE +
 *   canaried — else in-flight executions get nil config and kick. the HMAC canonical is unchanged
 *   (signed over the decoded values), so the signature matches both forms.
 * @returns {boolean} true when the v2 obfuscated bootstrap form is emitted
 */
export function bootstrap_v2_enabled(): boolean {

  return process.env.LUA_AEGIS_BOOTSTRAP_V2 === '1'

}

/**
 * @description rollout flag for the LGS_INIT pre-init delivery (bsdata slot 23 + keyed HMAC sig slot 24).
 *   when 1 AND a script has non-empty preinit_code AND the v2 bootstrap is active, build_bootstrap appends
 *   the AK1-encrypted pre-init block + its HMAC sig, which the loader VERIFIES then loadstring's at run()
 *   start (before auth). OFF by default → slots 23/24 never appended → bootstrap byte-identical to today.
 *   the pre-init runs in its own chunk (no loader-local access) so it cannot weaken the loader. mirrors
 *   bootstrap_v2_enabled() — SAFE to flip ON only after a loader that reads slot 23/24 is LIVE + canaried.
 * @returns {boolean} true when LGS_INIT pre-init slot emission is enabled
 */
export function preinit_enabled(): boolean {

  return process.env.LUA_AEGIS_PREINIT === '1'

}
