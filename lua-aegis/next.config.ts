import type { NextConfig } from 'next'

const config: NextConfig = {
  output            : 'standalone',
  allowedDevOrigins : ['192.168.1.5'],
  experimental: {
    serverActions: { allowedOrigins: ['localhost:3000', '192.168.1.5:3000'] },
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

export default config
