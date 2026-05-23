import type { Metadata }     from 'next'
import localFont              from 'next/font/local'
import { TopbarProvider }     from '@/components/layout/topbar'
import { ToastProvider }      from '@hui-component/toast'
import { SystemGuard }        from '@/components/layout/system_guard'
import { ConsoleSilencer }    from '@/components/system/console_silencer'
import { get_session_user }   from '@core/security/session'
import './globals.css'

// - cache-bust epoch: changing this value forces Turbopack to regenerate ALL chunk hashes because    - \\
// - the root layout transitively imports everything. used to invalidate browser-cached 404 entries   - \\
// - from deploy-race windows. bump this when you need a full chunk-hash reset.                       - \\
export const __cache_epoch = 1716422401

const __font = localFont({
  src: [
    { path: '../public/fonts/unica77.otf', weight: '300 500' },
    { path: '../public/fonts/Unica77LLWeb-Medium.woff2',  weight: '500 900' },
  ],
  variable: '--font-sans',
  display : 'swap',
})

const __og_image = '/assets/synccodeuploadedcontent/comingsoonby7yuw.png'
const __icon     = '/assets/synccodeuploadedcontent/imgb.png'
const __desc     = "Keep your Roblox scripts from getting leaked. Device-locked keys, a whitelist, and a loader that's a pain to rip apart."

export const metadata: Metadata = {
  metadataBase: new URL('https://luaegis.net'),
  title       : 'Lua Aegis — anti-leak script delivery for Roblox',
  description : __desc,
  icons       : { icon: __icon, shortcut: __icon, apple: __icon },
  openGraph   : {
    type    : 'website',
    siteName: 'Lua Aegis by Synced',
    url     : 'https://luaegis.net',
    title   : 'Lua Aegis — anti-leak script delivery for Roblox',
    description: __desc,
    images  : [{ url: __og_image, width: 870, height: 549, alt: 'Lua Aegis' }],
  },
  twitter     : {
    card       : 'summary_large_image',
    title      : 'Lua Aegis — anti-leak script delivery for Roblox',
    description: __desc,
    images     : [__og_image],
  },
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // - read session on server — topbar rendered with correct user, zero flash - \\
  const initial_user = await get_session_user()

  return (
    <html lang="en" className={`dark ${__font.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <ConsoleSilencer />
        <SystemGuard>
          <TopbarProvider initial_user={initial_user}>
            {/* - z-400 keeps the toast region above the user-detail modal (backdrop=z-299, content=z-300) - */}
            <ToastProvider className="z-400" />
            {children}
          </TopbarProvider>
        </SystemGuard>
      </body>
    </html>
  )
}
