'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { settleOverdueInternalExam } from '../actions/settle-overdue-internal-exam'

export function SettleForm({ sessionId }: Readonly<{ sessionId: string }>) {
  const [state, action, pending] = useActionState(settleOverdueInternalExam, null)
  return (
    <form action={action} className="flex flex-col items-center gap-2">
      <Input type="hidden" name="sessionId" value={sessionId} />
      <Button type="submit" disabled={pending}>
        Show my result
      </Button>
      {state && !state.success ? (
        <>
          <p role="alert" className="text-label text-destructive">
            {state.error}
          </p>
          <p className="text-label text-muted-foreground">
            If this does not work, contact your invigilator.
          </p>
        </>
      ) : null}
    </form>
  )
}
