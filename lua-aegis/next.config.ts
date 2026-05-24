import type { NextConfig } from 'next'
import createMDX            from '@next/mdx'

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

const config: NextConfig = {
  output                     : 'standalone',
  distDir                    : process.env.NEXT_DIST_DIR || '.next',
  poweredByHeader            : false,
  productionBrowserSourceMaps: false,
  allowedDevOrigins          : __dev_origins,
  // - register .md / .mdx as routable page extensions so app/(docs)/docs/<slug>/page.mdx works. - \\
  pageExtensions             : ['ts', 'tsx', 'js', 'jsx', 'md', 'mdx'],
  experimental: {
    serverActions: { allowedOrigins: __action_origins },
  },
  // - production: strip console.* from app code at build time. console.error stays so real errors - \\
  // - tetap nyampe ke browser. node_modules nggak ke-strip — di-handle runtime ConsoleSilencer.    - \\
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
    ],
    '/api/v3/projects/[project_uuid]/scripts/[script_uuid]': [
      './core/loader/branding.lua',
    ],
    // - luaegisinit.luau route reads either the plain template (dev) or the manually-obfuscated   - \\
    // - file (prod) at runtime. include BOTH so the standalone server can serve whichever the     - \\
    // - selected NODE_ENV resolves to. obfuscated file is owner-maintained — recreate it after     - \\
    // - any template edit by running the manual Luraph workflow.                                    - \\
    '/scripts/v4/req/luaegisinit.luau': [
      './core/loader/loader.template.lua',
      './core/loader/loader.obfuscated.luau',
    ],
  },
  // - override Cache-Control for /_next/static/ to remove `immutable`. Next.js default sends       - \\
  // - `public, max-age=31536000, immutable` which traps 404 responses in browser disk cache       - \\
  // - FOREVER (Chrome never revalidates immutable entries, even after cache clear). with            - \\
  // - `must-revalidate` the browser checks origin after 1h, so a deploy-race 404 self-heals.       - \\
  async headers() {
    return [{
      source: '/_next/static/:path*',
      headers: [{ key: 'Cache-Control', value: 'public, max-age=3600, must-revalidate' }],
    }]
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'cdn.discordapp.com'    },
      // - Roblox thumbnail CDN is load-balanced across t0..t7.rbxcdn.com (and tr.rbxcdn.com); - \\
      // - wildcard covers all current + future subdomains under rbxcdn.com.                    - \\
      { protocol: 'https', hostname: '**.rbxcdn.com'         },
      { protocol: 'https', hostname: 'thumbnails.roblox.com' },
    ],
  },
}

const __withMDX = createMDX({
  // - markdown remark/rehype plugins go here later (gfm, autolink headings, slug). - \\
  options: {},
})

export default __withMDX(config)
