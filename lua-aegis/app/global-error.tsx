'use client'

import localFont       from 'next/font/local'
import { ErrorScreen } from '@/components/error/error_screen'
import { RetryButton } from '@/components/error/retry_button'
import './globals.css'

// - global-error replaces the root layout entirely, so it must re-establish the font + globals. - \\
const __font = localFont({
  src: [
    { path: '../public/fonts/unica77.otf', weight: '300 500' },
    { path: '../public/fonts/Unica77LLWeb-Medium.woff2', weight: '500 900' },
  ],
  variable: '--font-sans',
  display : 'swap',
})

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {

  return (
    <html lang="en" className={`dark ${__font.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <ErrorScreen
          code ="500"
          label="Application Error"
          tone ="danger"
          lines={[
            'The application failed to load correctly.',
            'Please try again in a moment.',
          ]}
        >
          <RetryButton on_retry={reset} />
        </ErrorScreen>
      </body>
    </html>
  )

}
