// - route-group layout for /docs/*. server component — loads Geist Mono via next/font/google so the - \\
// - @font-face rules are emitted at build time and the variable lands on a stable ancestor element.   - \\
// - delegates to DocsShell (client) for chrome + theme provider.                                       - \\
import { Geist_Mono } from 'next/font/google'
import { DocsShell }  from '@/components/docs/docs_shell'

// - Geist Mono → --font-geist-mono. applied to the wrapping div so every descendant inside the docs - \\
// - surface can consume it via globals.css. swap display = font-display: swap (avoids FOIT).         - \\
const __mono = Geist_Mono({
  subsets : ['latin'],
  variable: '--font-geist-mono',
  display : 'swap',
})

export const metadata = {
  title      : 'Lua Aegis Docs',
  description: 'Build and ship Lua Aegis integrations: API keys, ad system, macros, SDK.',
}

export default function DocsRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={__mono.variable}>
      <DocsShell>{children}</DocsShell>
    </div>
  )
}
