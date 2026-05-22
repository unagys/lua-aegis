import type { Metadata } from 'next'
import { ErrorScreen }   from '@/components/error/error_screen'

export const metadata: Metadata = {
  title : '404 — Not Found',
  robots: { index: false, follow: false },
}

export default function NotFound() {

  return (
    <ErrorScreen
      code ="404"
      label="Not Found"
      lines={[
        'The page you are looking for does not exist or has been moved.',
        'Check the address, or head back to where you started.',
      ]}
    />
  )

}
