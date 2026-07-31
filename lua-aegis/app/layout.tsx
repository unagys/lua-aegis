import type { Metadata }     from 'next'
import { GeistMono }          from 'geist/font/mono'
import { cookies, headers }   from 'next/headers'
import { TopbarProvider }     from '@/components/layout/topbar'
import { ToastProvider }      from '@hui-component/toast'
import { SystemGuard }        from '@/components/layout/system_guard'
import { ConsoleSilencer }    from '@/components/system/console_silencer'
import { ChunkRecoveryListener } from '@/components/system/chunk_recovery_listener'
import { ThemeProvider }      from '@/components/layout/theme'
import { __THEME_COOKIE,
         parse_theme_pref }   from '@/lib/theme_cookie'
import { public_asset_url }   from '@/lib/public_asset_url'
import { get_session_user }   from '@core/security/session'
import './globals.css'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

// - no-flash theme bootstrap: runs synchronously before first paint. reads the theme cookie, falls - \\
// - back to the OS preference when it's 'system' / absent, and writes the resolved .light/.dark     - \\
// - class onto <html>. dashboard-only: marketing + auth subtrees force their own .dark wrapper.     - \\
const __theme_boot = `!function(){try{var e=document.documentElement,m=document.cookie.match(/(?:^|;\\s*)__atmc__theme=([^;]+)/),p=m?decodeURIComponent(m[1]):"system",d="dark"===p||("light"!==p&&window.matchMedia("(prefers-color-scheme: dark)").matches);e.classList.remove("light","dark");e.classList.add(d?"dark":"light")}catch(t){}}()`

// - cache-bust epoch: changing this value forces Turbopack to regenerate ALL chunk hashes because    - \\
// - the root layout transitively imports everything. used to invalidate browser-cached 404 entries   - \\
// - from deploy-race windows. bump this when you need a full chunk-hash reset.                       - \\
export const __cache_epoch = 1716422401

const __og_image = public_asset_url('/assets/content/imgbysyntiah.png')
const __icon     = public_asset_url('/assets/synccodeuploadedcontent/imgb.png')
const __desc     = "Your #1 Roblox Script Whitelister. Keep your script protected from crackers, leaks, and unauthorized users."

export const metadata: Metadata = {
  metadataBase: new URL('https://luaegis.net'),
  title       : 'Lua Aegis - Your #1 Script Whitelister',
  description : __desc,
  icons       : { icon: __icon, shortcut: __icon, apple: __icon },
  openGraph   : {
    type    : 'website',
    siteName: 'Lua Aegis by Synced',
    url     : 'https://luaegis.net',
    title   : 'Lua Aegis - Your #1 Script Whitelister',
    description: __desc,
    images  : [{ url: __og_image, width: 870, height: 406, alt: 'Lua Aegis' }],
  },
  twitter     : {
    card       : 'summary_large_image',
    title      : 'Lua Aegis - Your #1 Script Whitelister',
    description: __desc,
    images     : [__og_image],
  },
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // - read session on server — topbar rendered with correct user, zero flash - \\
  const initial_user = await get_session_user()

  // - seed the theme from the cookie so the server-rendered <html> class matches the no-flash    - \\
  // - script. 'system' (and first-visit) render dark on the server, then the script + ThemeProvider - \\
  // - correct to the OS preference before paint. - \\
  const __theme_pref = parse_theme_pref((await cookies()).get(__THEME_COOKIE)?.value)
  const __html_class = __theme_pref === 'light' ? 'light' : 'dark'

  // - CSP nonce forwarded by middleware.ts via the x-nonce request header — required for the inline - \\
  // - theme-boot <script> below to pass 'script-src ... nonce-...' instead of being blocked. - \\
  const __nonce = (await headers()).get('x-nonce') ?? undefined

  return (
    <html lang="en" className={`${__html_class} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        <link rel="preconnect"    href="https://assets.luaegis.net" crossOrigin="anonymous" />
        <link rel="dns-prefetch"  href="https://assets.luaegis.net" />
        {/* - without these the browser only learns it needs the woff2 after the stylesheet parses, which - */}
        {/* - is the gap that makes text paint in the fallback and swap a moment later. only the two body - */}
        {/* - cuts are preloaded: italic and the heavier weights are rare enough that preloading them     - */}
        {/* - would just compete for bandwidth with the ones actually on screen.                          - */}
        <link
          rel        ="preload"
          as         ="font"
          type       ="font/woff2"
          crossOrigin="anonymous"
          href       ="/fonts/SF/web/SF-Pro-Text-Regular.woff2"
        />
        <link
          rel        ="preload"
          as         ="font"
          type       ="font/woff2"
          crossOrigin="anonymous"
          href       ="/fonts/SF/web/SF-Pro-Text-Medium.woff2"
        />
        {/* - no-flash theme boot — inline script in <head> runs synchronously during parse, before the - */}
        {/* - <body> paints (so no theme flash). placed in <head> (not <body>) so React doesn't hydrate  - */}
        {/* - it as a body child — that's what fired React 19's "inline <script> won't execute on client - */}
        {/* - render" warning. this is Next.js's official preventing-flash-before-hydration pattern.       - */}
        {/* - suppressHydrationWarning: browsers hide CSP nonces from the DOM (reads back as ""), while the - */}
        {/* - server HTML carries the real value. React 19 diffs nonce like any other attribute, so without - */}
        {/* - this every request logs a hydration mismatch. the script itself still runs. - */}
        <script nonce={__nonce} dangerouslySetInnerHTML={{ __html: __theme_boot }} suppressHydrationWarning />
      </head>
      <body className="font-sans antialiased bg-background text-foreground">
        <ConsoleSilencer />
        <ChunkRecoveryListener />
        <SystemGuard>
          <ThemeProvider initial={__theme_pref}>
            <TopbarProvider initial_user={initial_user}>
              {/* - z-400 keeps the toast region above the user-detail modal (backdrop=z-299, content=z-300) - */}
              <ToastProvider className="z-400" />
              {children}
            </TopbarProvider>
          </ThemeProvider>
        </SystemGuard>
      </body>
    </html>
  )
}
