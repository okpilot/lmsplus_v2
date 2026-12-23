'use client'

import { ErrorScreen } from '@/app/_components/error-screen'
import { useBoundaryError } from '@/app/_hooks/use-boundary-error'
import { useOnlineRetry } from '@/app/_hooks/use-online-retry'
import { Link } from '@/components/ui/link'
import { LoadingButton } from '@/components/ui/loading-button'

export default function IdentityError({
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
      title="This page did not load"
      action={
        <>
          <LoadingButton type="button" loading={online.pending} onClick={online.retry}>
            Try again
          </LoadingButton>
          <Link href="/app/dashboard">Open the dashboard</Link>
        </>
      }
    >
      <span className="block">Try again, or open the dashboard and do this step later.</span>
      {online.offline ? <span className="block">Check your connection and try again.</span> : null}
    </ErrorScreen>
  )
}
