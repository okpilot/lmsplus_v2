'use client'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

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
      <Button type="button" onClick={onRetry} disabled={pending}>
        Try again
      </Button>
    </Alert>
  )
}
