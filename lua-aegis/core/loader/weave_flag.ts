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
