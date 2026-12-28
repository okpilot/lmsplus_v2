'use client'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

type ExpiredNoticeProps = {
  submitting: boolean
  /** The last submit failed. */
  failed: boolean
  countdown: number
}

export function ExpiredNotice({ submitting, failed, countdown }: Readonly<ExpiredNoticeProps>) {
  const notSubmitted = failed && !submitting && countdown === 0
  return (
    <Alert tone="danger" role="alert" aria-live="assertive" aria-atomic="true" className="mt-3">
      <AlertTitle>
        {notSubmitted
          ? 'Time expired! The exam is not submitted yet.'
          : 'Time expired! Your answers will be submitted automatically.'}
      </AlertTitle>
      {!submitting && countdown > 0 && (
        <AlertDescription muted>Auto-submitting in {countdown}s...</AlertDescription>
      )}
    </Alert>
  )
}
