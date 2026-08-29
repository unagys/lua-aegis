import type { NextConfig } from 'next'
import createMDX            from '@next/mdx'
import path                 from 'node:path'
import { readdirSync,
         statSync,
         existsSync }       from 'node:fs'
import { public_asset_path,
         is_public_static_asset_path } from './lib/public_asset_encoding'

// - L-3 fix: dev origin sourced from env, not hardcoded. prod sets nothing → empty allowlist → no - \\
// - extra-origin trust ever ships. dev sets NEXT_PUBLIC_DEV_ORIGIN=192.168.1.5 (or whatever LAN IP - \\
// - they need) in their .env.local. accepts host or host:port — we normalize.                      - \\
const __dev_origin_raw = process.env.NEXT_PUBLIC_DEV_ORIGIN ?? ''
const __dev_origin_host = __dev_origin_raw.includes(':')
  ? __dev_origin_raw.split(':')[0]
  : __dev_origin_raw
const __dev_origins      : string[] = __dev_origin_host ? [__dev_origin_host] : []
const __action_origins   : string[] = ['localhost:3000']
if (__dev_origin_host) __action_origins.push(`${__dev_origin_host}:3000`)

// - assetPrefix: serve /_s/static/* (the stealth-renamed /_next/static/*) from a NEUTRAL host so ad/  - \\
// - privacy blockers can't kill the JS/CSS/fonts by matching the `ads.` hostname. EMPTY env = assets  - \\
// - stay same-origin (unchanged default). set NEXT_PUBLIC_STATIC_URL=https://static.luaegis.net once   - \\
// - that host is live + serving /_s/static/* with CORS. BUILD-TIME: REBUILD after changing it.          - \\
const __static_prefix = (process.env.NEXT_PUBLIC_STATIC_URL ?? '').trim().replace(/\/+$/, '')

// - images.path: serve the next/image optimizer from the current public image origin.                    - \\
// - so ad/privacy blockers can't kill images by matching `ads.`, AND so Cloudflare edge-caches the      - \\
// - optimized bytes near the user. built-in optimizer stays alive (default loader) — only the emitted   - \\
// - URL is prefixed. /_s/image is the deployed optimizer route (stealth rename of /_next/image), already - \\
// - reachable on the CDN host. BUILD-TIME: REBUILD after changing the host.                             - \\
const __default_assets_prefix = 'https://luaegis.net'
const __broken_assets_prefix  = 'https://assets.luaegis.net'
const __assets_raw            = (process.env.NEXT_PUBLIC_ASSETS_URL ?? __default_assets_prefix).trim().replace(/\/+$/, '')
const __assets_prefix         = !__assets_raw || __assets_raw === __broken_assets_prefix ? __default_assets_prefix : __assets_raw

// - deploymentId: stamp every build with a unique id so Next appends `?dpl=<id>` to all           - \\
// - /_next/static asset URLs. Turbopack chunk filenames are module-id based, NOT content-hashed,   - \\
// - so the SAME name can hold DIFFERENT bytes across builds. with /_next/static cached at the CDN   - \\
// - (max-age=3600), a redeploy left Cloudflare serving STALE chunks under reused names → the client - \\
// - entry never resolved → silent no-hydrate (black landing, no XHR). the per-build dpl query gives - \\
// - every deploy a fresh cache key at both the CDN and the browser, so stale chunks can't collide.  - \\
// - prod only: dev already sends no-store on /_next/static.                                          - \\
const __deployment_id = (
  process.env.NEXT_DEPLOYMENT_ID
  || process.env.GITHUB_SHA
  || Date.now().toString(36)
).slice(0, 32)

/**
 * @description collect root-relative image/font paths under public/assets for encoded CDN rewrites
 * @param {string} dir_abs - absolute directory to scan
 * @param {string} public_prefix - root-relative prefix matching dir_abs
 * @returns {string[]}
 */
function __collect_public_asset_paths(dir_abs: string, public_prefix: string): string[] {

  if (!existsSync(dir_abs)) return []

  const __paths: string[] = []
  for (const __entry of readdirSync(dir_abs)) {
    const __abs = path.join(dir_abs, __entry)
    const __rel = `${public_prefix}/${__entry}`
    const __stat = statSync(__abs)
    if (__stat.isDirectory()) {
      __paths.push(...__collect_public_asset_paths(__abs, __rel))
      continue
    }
    if (__stat.isFile() && is_public_static_asset_path(__rel)) __paths.push(__rel)
  }

  return __paths.sort((a, b) => a.localeCompare(b))

}

const __encoded_asset_rewrites = __collect_public_asset_paths(path.join(__dirname, 'public', 'assets'), '/assets')
  .map(source => ({
    source     : public_asset_path(source),
    destination: source,
  }))

const config: NextConfig = {
  // - cross-origin asset host (when set): emit absolute /_s/static URLs at static.luaegis.net.        - \\
  // - crossOrigin keeps <script>/<link>/font CORS mode consistent so the cross-origin fetches resolve. - \\
  ...(__static_prefix ? { assetPrefix: __static_prefix, crossOrigin: 'anonymous' as const } : {}),
  // - per-build cache-buster for /_next/static (see __deployment_id above). prod only. - \\
  ...(process.env.NODE_ENV === 'production' ? { deploymentId: __deployment_id } : {}),
  // - output: 'standalone' DELIBERATELY OMITTED. we run via custom server.ts (npm start:ws → tsx     - \\
  // - server.ts) which uses Next.js programmatic API; standalone mode produces a separate bundle     - \\
  // - at .next/standalone/server.js that nothing in this repo invokes. having it set ALSO triggered   - \\
  // - "next start does not work with output: standalone" warnings on every restart AND made the         - \\
  // - image-optimizer code path mis-resolve ./serve-static under tsx invocation (one-shot crash 2026-05-26). - \\
  // - outputFileTracingIncludes below is harmless without standalone — it just becomes a no-op.       - \\
  // - Cache Components: dynamic-by-default, no implicit caching. required by the 'use cache' blocks  - \\
  // - in components/docs. partialPrefetching + agentRules are 16.3-only keys and stay omitted.       - \\
  cacheComponents            : true,
  distDir                    : process.env.NEXT_DIST_DIR || '.next',
  poweredByHeader            : false,
  productionBrowserSourceMaps: false,
  allowedDevOrigins          : __dev_origins,
  // - register .md / .mdx as routable page extensions so app/(docs)/docs/<slug>/page.mdx works. - \\
  pageExtensions             : ['ts', 'tsx', 'js', 'jsx', 'md', 'mdx'],
  // - pin Turbopack's workspace root to lua-aegis/. there's an orphan package-lock.json at the   - \\
  // - repo root with no matching package.json; Next would otherwise infer that as the root and    - \\
  // - fail to resolve node_modules (tailwindcss / @solar-icons / etc.) from the wrong directory.  - \\
  turbopack                  : { root: path.resolve(__dirname) },
  // - weave (C1.a): keep the tree-sitter parser packages EXTERNAL so the bundler never tries to     - \\
  // - bundle their emscripten .wasm (web-tree-sitter loads it at runtime). they stay as node_modules - \\
  // - requires; the .wasm files are shipped via outputFileTracingIncludes below.                      - \\
  serverExternalPackages     : ['web-tree-sitter', 'tree-sitter-luau'],
  experimental: {
    serverActions: { allowedOrigins: __action_origins },
  },
  // - Production strips console calls from app code at build time. console.error remains visible. - \\
  // - Dependencies are not rewritten; ConsoleSilencer handles their runtime output.               - \\
  compiler: {
    removeConsole: { exclude: ['error'] },
  },
  // - include loader template + branding in standalone output for runtime fs reads - \\
  outputFileTracingIncludes: {
    '/api/v3/projects/[project_uuid]/scripts/[script_uuid]/loader': [
      './core/loader/loader.template.lua',
    ],
    // - script create + update + (optional) other paths that import @core/loader/wrap_script need - \\
    // - branding.lua bundled with them.                                                            - \\
    '/api/v3/projects/[project_uuid]/scripts': [
      './core/loader/branding.lua',
      // - weave (C1.a): the tree-sitter-luau grammar wasm + web-tree-sitter runtime wasm, loaded at - \\
      // - upload time by @core/loader/weave to parse + weave the source. without these the standalone - \\
      // - build can't weave (the upload falls back to un-woven → "Need Update").                      - \\
      './node_modules/web-tree-sitter/web-tree-sitter.wasm',
      './node_modules/tree-sitter-luau/tree-sitter-luau.wasm',
    ],
    '/api/v3/projects/[project_uuid]/scripts/[script_uuid]': [
      './core/loader/branding.lua',
      './node_modules/web-tree-sitter/web-tree-sitter.wasm',
      './node_modules/tree-sitter-luau/tree-sitter-luau.wasm',
    ],
    // - luaegisinit.luau route reads either the plain template (dev) or the manually-obfuscated   - \\
    // - file (prod) at runtime. include BOTH so the standalone server can serve whichever the     - \\
    // - selected NODE_ENV resolves to. obfuscated file is owner-maintained — recreate it after     - \\
    // - any template edit by running the manual Luraph workflow.                                    - \\
    '/scripts/v4/req/luaegisinit.luau': [
      './core/loader/loader.template.lua',
      './core/loader/loader.obfuscated.luau',
    ],
    // - docs/raw route reads .mdx source files at runtime to serve "Copy as Markdown" / "View raw". - \\
    // - bundle every page.mdx under app/(docs)/docs/ into the standalone output.                   - \\
    '/docs/raw/[[...slug]]': [
      './app/(docs)/docs/**/page.mdx',
    ],
  },
  async redirects() {

    return [{
      source     : '/checkout',
      destination: '/pricing',
      permanent  : false,
    }]

  },
  // - Cache-Control override. PROD: drop the default `immutable` so 404 deploy-race responses can - \\
  // - self-heal after max-age (Chrome never revalidates `immutable` entries, even after manual    - \\
  // - cache-clear). DEV: kill caching entirely — Turbopack rebuilds chunks on every save, and any - \\
  // - stale chunk in browser cache surfaces as "module factory not available" errors.              - \\
  async headers() {

    const __is_dev = process.env.NODE_ENV !== 'production'

    return [{
      source : '/_next/static/:path*',
      headers: [{
        key  : 'Cache-Control',
        value: __is_dev
          ? 'no-store, no-cache, must-revalidate, max-age=0'
          : 'public, max-age=3600, must-revalidate',
      }],
    }, {
      // - fonts (unlike <img>) are ALWAYS fetched in CORS mode by the browser when cross-origin, even   - \\
      // - without a crossorigin attribute — so cuts served from a custom asset origin                    - \\
      // - 404-silently-fail as a CORS error without this. public brand assets, so '*' is safe (no auth). - \\
      source : '/assets/:path*',
      headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }],
    }, {
      // - self-hosted font cuts use stable, version-controlled filenames. cache them immutably in      - \\
      // - production so text does not repaint after a needless revalidation on every navigation.      - \\
      source : '/fonts/SF/web/:file*',
      headers: [{
        key  : 'Cache-Control',
        value: __is_dev ? 'no-store, max-age=0' : 'public, max-age=31536000, immutable',
      }],
    }]
  },
  async rewrites() {

    // - postinstall (scripts/patch_next_stealth.sh) sed-patches node_modules/next/dist to emit    - \\
    // - /_s/ URLs unconditionally, for both dev and prod. prod nginx has a /_s/ → /_next/ location - \\
    // - rewrite to bridge that back to the real static handler; `next dev` has no nginx in front,  - \\
    // - so without this the dev server renders /_s/static/* script tags that 404. dev-only: prod   - \\
    // - keeps relying on nginx, this just mirrors the same bridge locally.                          - \\
    const __is_dev = process.env.NODE_ENV !== 'production'

    return {
      beforeFiles: [
        ...__encoded_asset_rewrites,
        ...(__is_dev ? [{ source: '/_s/static/:path*', destination: '/_next/static/:path*' }] : []),
        // - same reason as /_s/static above: /_s/image is the deploy-time rename of /_next/image, so - \\
        // - dev has no such route and every next/image URL 404s locally. dev-only.                    - \\
        ...(__is_dev ? [{ source: '/_s/image', destination: '/_next/image' }] : []),
      ],
    }

  },
  images: {
    // - emit optimizer URLs at the configured image origin. /_s/image IS the app's real optimizer          - \\
    // - route (stealth-renamed from /_next/image by the VPS deploy sed) and is ALREADY proxied on the CDN   - \\
    // - host → no extra nginx rewrite needed. the /_cdn/assets gateway needed a manual nginx block that was  - \\
    // - never deployed → 404. literal has no /_next/ so the deploy sed leaves it alone (already post-rename). - \\
    // - dev keeps the same path but drops the CDN host: local assets only exist on disk here, and the      - \\
    // - prod bucket would 404 every image added since the last deploy. the /_s/image dev rewrite below     - \\
    // - bridges it to the real optimizer route.                                                             - \\
    path: process.env.NODE_ENV === 'production' ? `${__assets_prefix}/_s/image` : '/_s/image',
    // - AVIF ~20-30% smaller than WebP → fewer bytes → faster load; falls back to WebP then original. - \\
    formats        : ['image/avif', 'image/webp'],
    qualities      : [75, 85],
    // - floor cache 31 days: browser + CF edge hold the optimized image long, revalidations rare. remote - \\
    // - avatars that change stay correct (their url param changes → new cache key). BUILD-TIME.            - \\
    minimumCacheTTL: 2678400,
    // - default imageSizes + the exact widths lib/discord_avatar.ts requests (512 avatar, 600/1024   - \\
    // - banner) — the optimizer 400s on any `w` not in this list, so proxied Discord avatars/banners   - \\
    // - need their sizes present here. BUILD-TIME: REBUILD after changing this list.                   - \\
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384, 512, 600, 1024],
    remotePatterns: [
      { protocol: 'https', hostname: 'cdn.discordapp.com'    },
      { protocol: 'https', hostname: 'assets.luaegis.net'     },
      { protocol: 'https', hostname: 'luaegis.net'            },
      // - Roblox thumbnail CDN is load-balanced across t0..t7.rbxcdn.com (and tr.rbxcdn.com); - \\
      // - wildcard covers all current + future subdomains under rbxcdn.com.                    - \\
      { protocol: 'https', hostname: '**.rbxcdn.com'         },
      { protocol: 'https', hostname: 'thumbnails.roblox.com' },
    ],
  },
}

// - GFM = tables, strikethrough, task lists, autolinks. rehype-slug = stable id on every heading - \\
// - so the right-rail TOC can anchor to them, and so /docs/foo#section deep-links keep working.   - \\
// -                                                                                                - \\
// - Turbopack needs plugin entries as serializable [moduleName, options] tuples, NOT imported     - \\
// - function references. Imports break the dev server with "does not have serializable options".  - \\
// - GFM = tables, strikethrough, task lists, autolinks. rehype-slug = stable id on every heading.   - \\
// - remark-frontmatter parses the YAML --- block at the top of MDX files; remark-mdx-frontmatter    - \\
// - exposes it as `export const frontmatter = {...}` inside the compiled module so per-page metadata - \\
// - (title, icon, description) can drive Next.js metadata + the sidebar without hand-writing it.    - \\
const __withMDX = createMDX({
  options: {
    remarkPlugins: [
      ['remark-frontmatter',      { type: 'yaml', marker: '-' }],
      ['remark-mdx-frontmatter',  { name: 'frontmatter' }],
      ['remark-gfm',              {}],
    ],
    rehypePlugins: [['rehype-slug', {}]],
  },
})

export default __withMDX(config)
