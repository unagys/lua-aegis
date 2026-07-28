import type { Metadata } from 'next'
import { ErrorScreen }   from '@/components/error/error_screen'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export const metadata: Metadata = {
  title : '403 — Forbidden',
  robots: { index: false, follow: false },
}

// - full-screen overlay so it covers the root-layout topbar without touching the layout tree. - \\
export default function ForbiddenPage() {

  return (
    <ErrorScreen
      code ="403"
      lines={[
        'You are not allowed to view this page, or your client is not recognized.',
        'Are you sure you are in the right place?',
      ]}
    />
  )

}
