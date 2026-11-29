'use client'

import { useEffect, useEffectEvent } from 'react'
import { ErrorScreen } from '@/app/_components/error-screen'
import { useBoundaryError } from '@/app/_hooks/use-boundary-error'
import { Button } from '@/components/ui/button'
import { POLL_MS } from '../_components/live-refresh'

export default function SittingError({
  error,
  retry,
}: Readonly<{
  error: Error & { digest?: string }
  retry: () => void
}>) {
  useBoundaryError(error)

  const tick = useEffectEvent(() => {
    if (!document.hidden) retry()
  })

  useEffect(() => {
    const id = setInterval(() => tick(), POLL_MS)
    return () => clearInterval(id)
  }, [])

  return (
    <ErrorScreen
      action={
        <Button type="button" onClick={() => retry()}>
          Try again
        </Button>
      }
    >
      Failed to load this sitting.
    </ErrorScreen>
  )
}
