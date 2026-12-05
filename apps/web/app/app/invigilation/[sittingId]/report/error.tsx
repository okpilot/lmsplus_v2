'use client'

import { ErrorScreen } from '@/app/_components/error-screen'
import { useBoundaryError } from '@/app/_hooks/use-boundary-error'
import { Button } from '@/components/ui/button'

export default function InvigilationReportError({
  error,
  retry,
}: Readonly<{
  error: Error & { digest?: string }
  retry: () => void
}>) {
  useBoundaryError(error)

  return (
    <ErrorScreen
      action={
        <Button type="button" onClick={() => retry()}>
          Try again
        </Button>
      }
    >
      Failed to load this report.
    </ErrorScreen>
  )
}
