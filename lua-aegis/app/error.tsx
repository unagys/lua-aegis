'use client'

import { useEffect, useState }   from 'react'
import { ErrorScreen }           from '@/components/error/error_screen'
import { RetryButton }           from '@/components/error/retry_button'
import { is_chunk_load_error,
         recover_from_chunk_error } from '@/lib/chunk_recovery'

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {

  const __is_chunk                      = is_chunk_load_error(error)
  const [reload_blocked, set_blocked]   = useState(false)

  useEffect(() => {

    // - surface to the console; hook real telemetry here later if needed - \\
    console.error('[ - APP ERROR - ]', error)

    // - deploy-race chunk failure: hard-reload once to pull the fresh build's chunk hashes. if the - \\
    // - guard suppressed it (already reloaded and still failing), fall back to the manual screen.  - \\
    if (__is_chunk && !recover_from_chunk_error()) set_blocked(true)

  }, [error, __is_chunk])

  // - chunk error → version-update copy + hard reload; everything else → generic 500 + reset(). - \\
  const __lines = __is_chunk
    ? reload_blocked
      ? ['We could not load part of the app.', 'Please reload the page to continue.']
      : ['A new version was just released.', 'Reloading to apply the update…']
    : [
        'An unexpected error occurred while loading this page.',
        'You can try again, or head back home.',
        '',
        error?.message ?? '',
      ]

  return (
    <ErrorScreen code="500" lines={__lines}>
      <RetryButton on_retry={__is_chunk ? () => window.location.reload() : reset} />
    </ErrorScreen>
  )

}
