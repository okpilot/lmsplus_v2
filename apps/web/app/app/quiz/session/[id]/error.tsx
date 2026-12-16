'use client'

import { ErrorScreen } from '@/app/_components/error-screen'
import { useBoundaryError } from '@/app/_hooks/use-boundary-error'
import { useOnlineRetry } from '@/app/_hooks/use-online-retry'
import { LoadingButton } from '@/components/ui/loading-button'

export default function QuizSessionError({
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
      className="min-h-dvh"
      action={
        <LoadingButton type="button" loading={online.pending} onClick={online.retry}>
          Try again
        </LoadingButton>
      }
    >
      <span className="block">This quiz could not be loaded.</span>
      {online.offline ? <span className="block">Check your connection and try again.</span> : null}
    </ErrorScreen>
  )
}
