// - client-safe public asset CDN helper. keep this free of lib/env.ts imports; it runs in client code. - \\

import { public_asset_path } from '@/lib/public_asset_encoding'

const __default_public_assets_url = 'https://assets.luaegis.net'

/**
 * @description prefix a root-relative /assets/... path with the public CDN host
 * @param {string} path - root-relative public asset path, e.g. '/assets/marketing/flags/id.svg' → https://assets.luaegis.net/...
 * @returns {string} absolute CDN url for /assets paths, otherwise the original value
 */
export function public_asset_url(path: string): string {

  if (!path.startsWith('/assets/')) return path

  const __raw    = (process.env.NEXT_PUBLIC_ASSETS_URL ?? __default_public_assets_url).trim()
  const __prefix = (__raw || __default_public_assets_url).replace(/\/+$/, '')
  return `${__prefix}${public_asset_path(path)}`

}

export { public_asset_path }
