'use client'

import { useEffect }   from 'react'
import localFont       from 'next/font/local'
import { ErrorScreen } from '@/components/error/error_screen'
import { RetryButton } from '@/components/error/retry_button'
import { is_chunk_load_error,
         recover_from_chunk_error } from '@/lib/chunk_recovery'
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

  const __is_chunk = is_chunk_load_error(error)

  useEffect(() => {

    // - deploy-race chunk failure at the root → hard-reload once to pull the fresh build's hashes. - \\
    if (__is_chunk) recover_from_chunk_error()

  }, [__is_chunk])

  return (
    <html lang="en" className={`dark ${__font.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <ErrorScreen
          code ="500"
          lines={
            __is_chunk
              ? ['A new version was just released.', 'Reloading to apply the update…']
              : ['The application failed to load correctly.', 'Please try again in a moment.']
          }
        >
          <RetryButton on_retry={__is_chunk ? () => window.location.reload() : reset} />
        </ErrorScreen>
      </body>
    </html>
  )

}
