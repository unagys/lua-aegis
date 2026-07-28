// - route-group layout for /docs/*. server component — delegates to DocsShell (client) for chrome  - \\
// - + theme provider. Geist Mono powers the docs code surface (--font-geist-mono, consumed in       - \\
// - globals.css `.docs-root code/pre`).                                                              - \\
// -                                                                                                   - \\
// - self-hosted via the `geist` npm package, NOT next/font/google. the google variant fetches the    - \\
// - woff2 from Google at BUILD time and bakes a `src: local(Arial)` fallback — so any build that      - \\
// - can't reach Google (e.g. the VPS) silently renders code in Arial (a sans face). the `geist`       - \\
// - package bundles the real woff2 + a monospace fallback chain, so code always stays monospace.      - \\
import { GeistMono }  from 'geist/font/mono'
import { DocsShell }  from '@/components/docs/docs_shell'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export const metadata = {
  title      : 'Lua Aegis Docs',
  description: 'Build and ship Lua Aegis integrations: API keys, ad system, macros, SDK.',
}

export default function DocsRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={GeistMono.variable}>
      <DocsShell>{children}</DocsShell>
    </div>
  )
}
