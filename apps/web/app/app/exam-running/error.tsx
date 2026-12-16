'use client'

import { ErrorScreen } from '@/app/_components/error-screen'
import { useBoundaryError } from '@/app/_hooks/use-boundary-error'
import { Button } from '@/components/ui/button'

export default function ExamRunningError({
  error,
  retry,
}: Readonly<{
  error: Error & { digest?: string }
  retry: () => void
}>) {
  useBoundaryError(error)

  return (
    <ErrorScreen
      className="min-h-screen"
      action={
        <Button type="button" onClick={() => retry()}>
          Try again
        </Button>
      }
    >
      If the exam does not open, contact your invigilator.
    </ErrorScreen>
  )
}
