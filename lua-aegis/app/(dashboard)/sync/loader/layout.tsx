// - route layout for the operator Loader tab. server component — applies the Geist Mono CSS var      - \\
// - (--font-geist-mono) so the testing console renders in true monospace, beating the app-wide goth   - \\
// - font. mirrors app/(dashboard)/sync/system/layout.tsx.                                              - \\
import { GeistMono } from 'geist/font/mono'

export default function LoaderLayout({ children }: { children: React.ReactNode }) {

  return <div className={GeistMono.variable}>{children}</div>

}
