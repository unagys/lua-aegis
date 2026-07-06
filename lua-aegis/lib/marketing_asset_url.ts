import { public_asset_url } from '@/lib/public_asset_url'

/**
 * @description prefix a root-relative /assets/... path with the public CDN host
 * @param {string} path - root-relative public asset path, e.g. '/assets/marketing/executors/codex.png'
 * @returns {string} absolute CDN url for /assets paths, otherwise the original value
 */
export function marketing_asset_url(path: string): string {

  return public_asset_url(path)

}
