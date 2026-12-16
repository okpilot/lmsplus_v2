'use client'

import { ErrorScreen } from '@/app/_components/error-screen'
import { useBoundaryError } from '@/app/_hooks/use-boundary-error'
import { useOnlineRetry } from '@/app/_hooks/use-online-retry'
import { LoadingButton } from '@/components/ui/loading-button'

export default function ExamRunningError({
  error,
  retry,
}: Readonly<{
  error: Error & { digest?: string }
  retry: () => void
}>) {
  useBoundaryError(error)
  const online = useOnlineRetry(retry)

  return (
    <ErrorScreen
      className="min-h-screen"
      action={
        <LoadingButton type="button" loading={online.pending} onClick={online.retry}>
          Try again
        </LoadingButton>
      }
    >
      <span className="block">If the exam does not open, contact your invigilator.</span>
      {online.offline ? <span className="block">Check your connection and try again.</span> : null}
    </ErrorScreen>
  )
}
