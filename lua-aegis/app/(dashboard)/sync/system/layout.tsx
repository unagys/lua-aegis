// - route layout for the operator System tab. server component — applies the Geist Mono CSS var    - \\
// - (--font-geist-mono) so the console log viewer (.console-mono) renders in true monospace, beating - \\
// - the app-wide SF Pro font. mirrors app/(docs)/layout.tsx; loading next/font HERE (not in the         - \\
// - 'use client' page) sidesteps the next/font-in-client-component constraint.                        - \\
import { GeistMono } from 'geist/font/mono'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export default function SystemLayout({ children }: { children: React.ReactNode }) {

  return <div className={GeistMono.variable}>{children}</div>

}
