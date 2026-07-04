// - client-safe prefix helper for static marketing images shipped under public/assets/marketing/*.  - \\
// - when NEXT_PUBLIC_ASSETS_URL is set, these load from assets.luaegis.net instead of same-origin    - \\
// - so ad/privacy blockers can't nuke them by the `ads.` hostname, and Cloudflare edge-caches them.    - \\
// - NEXT_PUBLIC_* is inlined at build time, so reading process.env directly here is safe from client   - \\
// - components — do NOT import lib/env.ts here, it pulls server-only secrets into the client bundle.  - \\

/**
 * @description prefix a root-relative /assets/... path with the neutral assets CDN host when configured
 * @param {string} path - root-relative public asset path, e.g. '/assets/marketing/executors/codex.png'
 * @returns {string} absolute CDN url when NEXT_PUBLIC_ASSETS_URL is set, else the path unchanged
 */
export function marketing_asset_url(path: string): string {

  const __prefix = (process.env.NEXT_PUBLIC_ASSETS_URL ?? '').trim().replace(/\/+$/, '')
  return __prefix ? `${__prefix}${path}` : path

}
