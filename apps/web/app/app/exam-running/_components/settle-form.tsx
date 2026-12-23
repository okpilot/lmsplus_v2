'use client'

import { TriangleAlert } from 'lucide-react'
import { useActionState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { LoadingButton } from '@/components/ui/loading-button'
import { settleOverdueInternalExam } from '../actions/settle-overdue-internal-exam'

export function SettleForm({ sessionId }: Readonly<{ sessionId: string }>) {
  const [state, action, pending] = useActionState(settleOverdueInternalExam, null)
  return (
    <form action={action} className="flex flex-col items-center gap-2">
      <Input type="hidden" name="sessionId" value={sessionId} />
      <LoadingButton type="submit" loading={pending} loadingText="Opening your result…">
        Show my result
      </LoadingButton>
      {state && !state.success ? (
        <Alert tone="caution" size="compact" role="alert">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
    </form>
  )
}
