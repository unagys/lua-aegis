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
