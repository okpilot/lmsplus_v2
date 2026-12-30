'use client'

import { useEffect, useEffectEvent, useRef } from 'react'
import { askServerNow, serverNow, useServerAnswer, useServerNow } from '@/lib/server-clock'
import { effectiveLimitSeconds } from '@/lib/session-deadline'
import { formatClock } from '../../_components/format-clock'

type ExamCountdownTimerProps = {
  timeLimitSeconds: number
  extraSeconds?: number
  extraCaption?: 'student' | 'staff'
  startedAt: number | null
  onExpired: () => void
  className?: string
}

const EXTRA_CAPTION = { student: 'added by your invigilator', staff: 'granted' } as const

function getTimerClass(remaining: number): string {
  if (remaining <= 60) return 'text-danger font-semibold'
  if (remaining <= 300) return 'text-caution font-semibold'
  return 'text-muted-foreground'
}

function remainingClass(remaining: number | null): string {
  return remaining === null ? 'text-muted-foreground' : getTimerClass(remaining)
}

type CountdownOpts = {
  effectiveLimit: number
  startedAt: number | null
  onExpired: () => void
}

/** Calls `onExpired` once per limit, only after a fresh answer of the server at or after the end. */
function useExpiry(over: boolean, { effectiveLimit, startedAt, onExpired }: CountdownOpts) {
  const serverAnswer = useServerAnswer()
  // Effective limit onExpired last fired for; an extension changes it and re-arms the expiry.
  const firedForLimitRef = useRef<number | null>(null)
  /** The end that the server is asked about, and the answer that was there before. */
  const askedRef = useRef<{ limit: number; before: typeof serverAnswer } | null>(null)
  const expire = useEffectEvent(() => {
    const now = serverNow()
    if (now === null || startedAt === null || now < startedAt + effectiveLimit * 1000) return
    firedForLimitRef.current = effectiveLimit
    onExpired()
  })
  useEffect(() => {
    if (!over) {
      askedRef.current = null
      return
    }
    if (firedForLimitRef.current === effectiveLimit) return
    if (askedRef.current?.limit === effectiveLimit) {
      if (askedRef.current.before !== serverAnswer) expire()
      return
    }
    askedRef.current = { limit: effectiveLimit, before: serverAnswer }
    askServerNow().catch(() => {
      // The clock asks again until the server answers.
    })
  }, [over, effectiveLimit, serverAnswer])
}

function useCountdownRemaining(opts: CountdownOpts): number | null {
  const now = useServerNow()
  const { startedAt, effectiveLimit } = opts
  const remaining =
    now === null || startedAt === null
      ? null
      : Math.max(0, effectiveLimit - Math.floor((now - startedAt) / 1000))
  useExpiry(remaining === 0, opts)
  return remaining
}

export function ExamCountdownTimer({
  timeLimitSeconds,
  extraSeconds = 0,
  extraCaption = 'student',
  startedAt,
  onExpired,
  className,
}: Readonly<ExamCountdownTimerProps>) {
  const remaining = useCountdownRemaining({
    effectiveLimit: effectiveLimitSeconds(timeLimitSeconds, extraSeconds),
    startedAt,
    onExpired,
  })

  return (
    <>
      <span className={`tabular-nums ${remainingClass(remaining)} ${className ?? ''}`}>
        {remaining === null ? '--:--' : formatClock(remaining)}
      </span>
      {extraSeconds > 0 && (
        <span className="text-caption text-muted-foreground">
          {`+${Math.round(extraSeconds / 60)} min ${EXTRA_CAPTION[extraCaption]}`}
        </span>
      )}
    </>
  )
}
