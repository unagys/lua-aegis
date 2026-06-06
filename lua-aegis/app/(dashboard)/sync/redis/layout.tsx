// - route layout for the operator Redis tab. server component — applies the Geist Mono CSS var so the - \\
// - session-id / key columns render in true monospace, beating the app-wide goth font. mirrors the     - \\
// - System tab layout; loading next/font HERE (not in the 'use client' page) sidesteps the next/font-   - \\
// - in-client-component constraint.                                                                     - \\
import { GeistMono } from 'geist/font/mono'

export default function RedisLayout({ children }: { children: React.ReactNode }) {

  return <div className={GeistMono.variable}>{children}</div>

}
