import __tamper_cfg from './_tamper_blacklist.json'
import __ad_cfg     from './_ad_blacklist.json'

// - blacklist policy — single source of truth for "how long to ban + why, per cause".             - \\
// - durations + reasons live in the sibling JSON files so ops can tune them without touching code:   - \\
// -   _tamper_blacklist.json  — server/loader tamper types (1-5) + forged-signature kicks.           - \\
// -   _ad_blacklist.json      — ad-reward gate fails (e.g. velocity / "completed too quickly").       - \\
// - `minutes: null` means a permanent (total) ban; a number means a temporary ban of that length.    - \\
// - `reason` is the ban label stored on the record / shown to ops.                                   - \\
// - NOTE: configs are bundled at build time — changing a value needs a redeploy.                     - \\

export type tamper_type_code = 1 | 2 | 3 | 4 | 5 | 6

interface tamper_rule {

  label  : string
  minutes: number | null
  reason : string

}

interface tamper_config {

  types            : Record<string, tamper_rule>
  invalid_signature: { minutes: number | null; reason: string }

}

interface ad_rule {

  minutes: number
  reason : string

}

interface ad_config {

  velocity_fail: ad_rule

}

const __tamper = __tamper_cfg as tamper_config
const __ad     = __ad_cfg     as ad_config

/**
 * @description ban length (seconds) for a server/loader tamper type. `null` = permanent (total ban).
 * @param {tamper_type_code} type_code one of the stable tamper type codes (1-5)
 * @returns {number | null} seconds to ban, or null for a permanent ban
 */
export function tamper_ban_seconds(type_code: tamper_type_code): number | null {

  const rule = __tamper.types[String(type_code)]
  if (!rule || rule.minutes === null) return null
  return rule.minutes * 60

}

/**
 * @description ban reason for a server/loader tamper type. null if the type code is unknown.
 * @param {tamper_type_code} type_code one of the stable tamper type codes (1-5)
 * @returns {string | null} the configured ban reason, or null
 */
export function tamper_reason(type_code: tamper_type_code): string | null {

  return __tamper.types[String(type_code)]?.reason ?? null

}

/**
 * @description ban length (seconds) for a forged-envelope-signature kick. Always temporary.
 * @returns {number} seconds to ban
 */
export function invalid_signature_ban_seconds(): number {

  return (__tamper.invalid_signature.minutes ?? 1440) * 60

}

/**
 * @description ban reason for a forged-envelope-signature kick.
 * @returns {string} the configured ban reason
 */
export function invalid_signature_reason(): string {

  return __tamper.invalid_signature.reason

}

/**
 * @description ad-reward velocity gate rule — ban length + reason for a "completed too quickly"
 *   fail. Deliberately a short, temporary ban (never a total/permanent one). Scope (discord vs
 *   ip/visitor) is decided by the caller based on the reward's identity model.
 * @returns {{ seconds: number; reason: string }}
 */
export function ad_velocity_rule(): { seconds: number; reason: string } {

  const rule = __ad.velocity_fail
  return { seconds: rule.minutes * 60, reason: rule.reason }

}
