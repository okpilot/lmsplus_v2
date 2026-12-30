'use client'

import { CircleAlert, CircleCheck, CloudUpload } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useServerUnreachable } from '@/lib/server-clock'
import { useConnectionState, useUnsentAreStored } from '../_hooks/use-connection-state'
import type { QuizState } from '../_hooks/use-quiz-state'
import { saveLineText } from '../_utils/save-line-text'
import { stopwatchMs } from '../_utils/stopwatch'

export const STALL_ESCAPE_MS = 60_000

/** True once the calls have waited for STALL_ESCAPE_MS. */
function useStalled(waitingSince: number | null): boolean {
  const [stalledSince, setStalledSince] = useState<number | null>(null)
  useEffect(() => {
    if (waitingSince === null) return
    const left = waitingSince + STALL_ESCAPE_MS - stopwatchMs()
    const timer = setTimeout(() => setStalledSince(waitingSince), left)
    return () => clearTimeout(timer)
  }, [waitingSince])
  return waitingSince !== null && stalledSince === waitingSince
}

export function ProblemAlert({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <Alert role="alert" tone="caution" size="compact">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  )
}

function ReloadOffer() {
  const stored = useUnsentAreStored()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-caption text-muted-foreground">
        {stored
          ? 'Answers that are not saved yet are sent again after the reload.'
          : 'Reloading loses answers that are not saved.'}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>
        Reload page
      </Button>
    </div>
  )
}

type SaveLineProps = {
  s: Pick<QuizState, 'isExam' | 'answerSaves'>
  timeOver?: boolean
}

/** The fixed line with the state of the connection and of the answers. */
export function SaveLine({ s, timeOver = false }: Readonly<SaveLineProps>) {
  const { status, waitingSince } = useConnectionState()
  const stalled = useStalled(waitingSince)
  // With nothing left to save, only the clock notices that the connection is gone.
  const clockOffline = useServerUnreachable(timeOver) && status === 'ok'
  const { problem, text } = saveLineText({
    status: clockOffline ? 'offline' : status,
    timeOver,
    isExam: s.isExam,
    ...s.answerSaves,
  })
  const Icon = s.answerSaves.unsaved > 0 ? CloudUpload : CircleCheck
  return (
    <div className="flex flex-col gap-2">
      {problem && <ProblemAlert>{text}</ProblemAlert>}
      {/* A reload cannot work without internet. */}
      {status === 'slow' && stalled && <ReloadOffer />}
      {/* Always mounted: a screen reader announces a text only in a region that is there already. */}
      <p
        role="status"
        className={
          problem ? 'sr-only' : 'flex min-h-5 items-start gap-2 text-caption text-muted-foreground'
        }
      >
        {!problem && text && <Icon className="mt-0.5 size-icon-sm shrink-0" aria-hidden="true" />}
        {!problem && text}
      </p>
    </div>
  )
}
