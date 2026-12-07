'use client'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { LoadingButton } from '@/components/ui/loading-button'

type SubjectsLoadFailedAlertProps = {
  onRetry: () => void
  pending?: boolean
  message?: string
}

export function SubjectsLoadFailedAlert({
  onRetry,
  pending,
  message = 'Quiz subjects could not be loaded.',
}: Readonly<SubjectsLoadFailedAlertProps>) {
  return (
    <Alert tone="danger" role="alert">
      <AlertDescription>{message}</AlertDescription>
      <LoadingButton type="button" onClick={onRetry} loading={pending} loadingText="Retrying…">
        Try again
      </LoadingButton>
    </Alert>
  )
}
