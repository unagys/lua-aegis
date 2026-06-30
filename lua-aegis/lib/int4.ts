// - postgres int4 ("integer") max. project limit settings (instance_limit, rbx_account_limit) live in - \\
// - a jsonb blob but flow into integer RPC params (e.g. user_try_track_roblox_uid.p_limit), so a       - \\
// - misconfigured "unlimited" typed as a huge number (e.g. 1e15) overflows int4 and spams Postgres     - \\
// - "value ... is out of range for type integer" on every execution. clamp every such limit to this   - \\
// - range at the dashboard write boundary AND defensively where it's used.                             - \\

export const __int4_max = 2_147_483_647

/**
 * @description clamp an untrusted number into the valid postgres int4 range [0, 2147483647]. non-finite
 *   input → 0. floors fractional input. use for limit/count settings that end up in an integer column
 *   or RPC param.
 * @param {number} value
 * @returns {number}
 */
export function clamp_int4(value: number): number {

  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(Math.floor(value), __int4_max))

}
