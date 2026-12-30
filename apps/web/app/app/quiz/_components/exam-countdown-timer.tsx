'use client'

import { useEffect, useEffectEvent, useRef } from 'react'
import { useServerNow } from '@/lib/server-clock'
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

function useCountdownRemaining(
  effectiveLimit: number,
  startedAt: number | null,
  onExpired: () => void,
): number | null {
  // Effective limit onExpired last fired for; an extension changes it and re-arms the expiry.
  const firedForLimitRef = useRef<number | null>(null)
  const now = useServerNow()
  const remaining =
    now === null || startedAt === null
      ? null
      : Math.max(0, effectiveLimit - Math.floor((now - startedAt) / 1000))
  const over = remaining === 0
  const expire = useEffectEvent(onExpired)
  useEffect(() => {
    if (!over || firedForLimitRef.current === effectiveLimit) return
    firedForLimitRef.current = effectiveLimit
    expire()
  }, [over, effectiveLimit])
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
  const remaining = useCountdownRemaining(
    effectiveLimitSeconds(timeLimitSeconds, extraSeconds),
    startedAt,
    onExpired,
  )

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
