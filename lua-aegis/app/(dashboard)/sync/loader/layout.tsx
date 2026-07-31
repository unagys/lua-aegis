// - route layout for the operator Loader tab. server component — applies the Geist Mono CSS var      - \\
// - (--font-geist-mono) so the testing console renders in true monospace, beating the app-wide SF Pro   - \\
// - font. mirrors app/(dashboard)/sync/system/layout.tsx.                                              - \\
import { GeistMono } from 'geist/font/mono'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export default function LoaderLayout({ children }: { children: React.ReactNode }) {

  return <div className={GeistMono.variable}>{children}</div>

}
