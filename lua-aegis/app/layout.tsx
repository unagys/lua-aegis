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

// - global brand font: Cursor Gothic (goth). drives --font-sans, which globals.css applies to    - \\
// - every element + every HeroUI component via `* { font-family: var(--font-sans) }`. four faces  - \\
// - so font-bold / italic resolve to real cuts instead of synthesized ones.                       - \\
const __font = localFont({
  src: [
    { path: '../public/fonts/goth/goth.woff2',            weight: '100 500', style: 'normal' },
    { path: '../public/fonts/goth/goth-Italic.woff2',     weight: '100 500', style: 'italic' },
    { path: '../public/fonts/goth/goth-Bold.woff2',       weight: '600 900', style: 'normal' },
    { path: '../public/fonts/goth/goth-BoldItalic.woff2', weight: '600 900', style: 'italic' },
  ],
  variable: '--font-sans',
  display : 'swap',
})

const __og_image = '/assets/content/imgbysyntiah.png'
const __icon     = '/assets/synccodeuploadedcontent/imgb.png'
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
