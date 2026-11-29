'use client'

import { useEffect, useEffectEvent, useRef } from 'react'
import { ErrorScreen } from '@/app/_components/error-screen'
import { useBoundaryError } from '@/app/_hooks/use-boundary-error'
import { Button } from '@/components/ui/button'
import { POLL_MS } from '../_components/live-refresh'

export const MAX_AUTO_RETRIES = 3

export default function SittingError({
  error,
  retry,
}: Readonly<{
  error: Error & { digest?: string }
  retry: () => void
}>) {
  useBoundaryError(error)

  const autoRetries = useRef(0)

  const tick = useEffectEvent(() => {
    if (document.hidden || autoRetries.current >= MAX_AUTO_RETRIES) return
    autoRetries.current += 1
    retry()
  })

  const manualRetry = () => {
    autoRetries.current = 0
    retry()
  }

  useEffect(() => {
    const id = setInterval(() => tick(), POLL_MS)
    return () => clearInterval(id)
  }, [])

  return (
    <ErrorScreen
      action={
        <Button type="button" onClick={manualRetry}>
          Try again
        </Button>
      }
    >
      Failed to load this sitting.
    </ErrorScreen>
  )
}
