// - shared layout constants for the rewards-flow diagram - \\
// - kept in a separate module so flow-data.ts reads as a flat node-list, not a layout calculation - \\

/**
 * @description horizontal lanes (y bands) for the diagram. ordered top→bottom.
 *   nodes of the same conceptual role sit on the same y to make the diagram readable
 *   as a left-to-right timeline with role-rows.
 */
export const LANE = {
  ext     : -260, // - third-party services (CF Turnstile, FingerprintJS, IPQS, Discord OAuth) - \\
  cs      : -100, // - client-side anti-userscript probes - \\
  visitor :   60,
  browser :  220,
  api     :  400, // - lua-aegis API endpoints (server-side route handlers) - \\
  sv      :  580, // - server-side anti-bypass probes - \\
  decision:  760,
  db      :  940,
  provider:1120, // - ad providers (Linkvertise / Work.ink / Lootlabs) - \\
  prov_ab :1340, // - provider-side anti-bypass APIs; pushed below provider stack which is 3 × 130 px tall - \\
  out     :1900, // - failure outcome stacks. clear of cs / sv probes that extend down through other lanes - \\
} as const

// - column spacing. 340 gives ~50 px breathing room between 288 px (w-72) wide nodes - \\
export const COL_GAP = 340

/**
 * @description column position by index. col(0) = 0, col(1) = 280, etc.
 * @param i  - column index (≥ 0)
 * @returns x coordinate
 */
export function col(i: number): number {

  return i * COL_GAP

}

// - vertical spacing inside a same-column stack. tuned per lane density. - \\
export const VSTACK = {
  default: 130,
  cs     : 170,  // - defense nodes are ~140 px tall after the 2-line cavity wraps; 170 gives 30 px breathing - \\
  sv     : 160,  // - same as cs; server defense nodes have similarly long technique text - \\
  out    : 120,  // - outcome nodes are ~80 px; 120 gives clear separation when 10+ outcomes stack - \\
  prov_ab: 160,
} as const
