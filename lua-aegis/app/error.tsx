'use client'

import { useEffect }       from 'react'
import { ErrorScreen }     from '@/components/error/error_screen'
import { RetryButton }     from '@/components/error/retry_button'
import { use_chunk_recovery,
         chunk_error_lines } from '@/lib/chunk_recovery'

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {

  const { is_chunk, reload_blocked } = use_chunk_recovery(error)

  useEffect(() => {
    // - surface to the console; hook real telemetry here later if needed - \\
    console.error('[ - APP ERROR - ]', error)
  }, [error])

  // - chunk error → version-update copy + hard reload; everything else → generic 500 + reset(). - \\
  const __lines = is_chunk
    ? chunk_error_lines(reload_blocked)
    : [
        'An unexpected error occurred while loading this page.',
        'You can try again, or head back home.',
        '',
        error?.message ?? '',
      ]

  return (
    <ErrorScreen code="500" lines={__lines}>
      <RetryButton on_retry={is_chunk ? () => window.location.reload() : reset} />
    </ErrorScreen>
  )

}
