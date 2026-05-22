import type { Metadata } from 'next'
import { ErrorScreen }   from '@/components/error/error_screen'

export const metadata: Metadata = {
  title : '403 — Forbidden',
  robots: { index: false, follow: false },
}

// - full-screen overlay so it covers the root-layout topbar without touching the layout tree. - \\
export default function ForbiddenPage() {

  return (
    <ErrorScreen
      code ="403"
      label="Forbidden"
      tone ="warning"
      lines={[
        'You are not allowed to view this page, or your client is not recognized.',
        'Are you sure you are in the right place?',
      ]}
    />
  )

}
