'use client'

import { useEffect }   from 'react'
import { ErrorScreen } from '@/components/error/error_screen'
import { RetryButton } from '@/components/error/retry_button'

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {

  useEffect(() => {
    // - surface to the console; hook real telemetry here later if needed - \\
    console.error('[ - APP ERROR - ]', error)
  }, [error])

  return (
    <ErrorScreen
      code ="500"
      label="Something Broke"
      tone ="danger"
      lines={[
        'An unexpected error occurred while loading this page.',
        'You can try again, or head back home.',
      ]}
    >
      <RetryButton on_retry={reset} />
    </ErrorScreen>
  )

}
