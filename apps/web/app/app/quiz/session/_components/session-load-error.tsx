'use client'

import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert'
import { LoadingButton } from '@/components/ui/loading-button'

/** The questions could not load: the message, an optional hint and a Try again button. */
export function SessionLoadError({
  message,
  hint,
  onRetry,
  pending = false,
}: Readonly<{ message: string; hint?: string; onRetry: () => void; pending?: boolean }>) {
  return (
    <Alert role="alert" tone="danger" size="compact">
      <AlertDescription>{message}</AlertDescription>
      {hint ? <AlertDescription>{hint}</AlertDescription> : null}
      <AlertAction>
        <LoadingButton type="button" loading={pending} onClick={onRetry}>
          Try again
        </LoadingButton>
      </AlertAction>
    </Alert>
  )
}
