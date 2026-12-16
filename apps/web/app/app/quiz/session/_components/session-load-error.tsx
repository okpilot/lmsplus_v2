'use client'

import { ErrorScreen } from '@/app/_components/error-screen'
import { LoadingButton } from '@/components/ui/loading-button'

/** The questions could not load: the message, an optional hint and a Try again button. */
export function SessionLoadError({
  message,
  hint,
  onRetry,
  pending = false,
}: Readonly<{ message: string; hint?: string; onRetry: () => void; pending?: boolean }>) {
  return (
    <ErrorScreen
      className="min-h-dvh"
      action={
        <LoadingButton type="button" loading={pending} onClick={onRetry}>
          Try again
        </LoadingButton>
      }
    >
      <span className="block">{message}</span>
      {hint ? <span className="block">{hint}</span> : null}
    </ErrorScreen>
  )
}
