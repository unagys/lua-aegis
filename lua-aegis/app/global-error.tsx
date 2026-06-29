'use client'

import localFont       from 'next/font/local'
import { ErrorScreen } from '@/components/error/error_screen'
import { RetryButton } from '@/components/error/retry_button'
import { use_chunk_recovery,
         chunk_error_lines } from '@/lib/chunk_recovery'
import './globals.css'

// - global-error replaces the root layout entirely, so it must re-establish the font + globals. - \\
const __font = localFont({
  src: [
    { path: '../public/fonts/goth/goth.woff2',            weight: '100 500', style: 'normal' },
    { path: '../public/fonts/goth/goth-Italic.woff2',     weight: '100 500', style: 'italic' },
    { path: '../public/fonts/goth/goth-Bold.woff2',       weight: '600 900', style: 'normal' },
    { path: '../public/fonts/goth/goth-BoldItalic.woff2', weight: '600 900', style: 'italic' },
  ],
  variable: '--font-sans',
  display : 'swap',
})

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {

  const { is_chunk, reload_blocked } = use_chunk_recovery(error)

  const __lines = is_chunk
    ? chunk_error_lines(reload_blocked)
    : ['The application failed to load correctly.', 'Please try again in a moment.']

  return (
    <html lang="en" className={`dark ${__font.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <ErrorScreen code="500" lines={__lines}>
          <RetryButton on_retry={is_chunk ? () => window.location.reload() : reset} />
        </ErrorScreen>
      </body>
    </html>
  )

}
