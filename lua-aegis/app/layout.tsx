import type { Metadata }     from 'next'
import localFont              from 'next/font/local'
import { TopbarProvider }     from '@/components/layout/topbar'
import { ToastProvider }      from '@hui-component/toast'
import { SystemGuard }        from '@/components/layout/system_guard'
import { get_session_user }   from '@core/security/session'
import './globals.css'

const __font = localFont({
  src: [
    { path: '../public/fonts/unica77.otf', weight: '300 500' },
    { path: '../public/fonts/Unica77LLWeb-Medium.woff2',  weight: '500 900' },
  ],
  variable: '--font-sans',
  display : 'swap',
})

export const metadata: Metadata = {
  title      : 'Lua Aegis',
  description: 'Script protection and licensing platform',
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // - read session on server — topbar rendered with correct user, zero flash - \\
  const initial_user = await get_session_user()

  return (
    <html lang="en" className={`dark ${__font.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased">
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
