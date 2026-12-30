'use client'

import { useServerNow } from '@/lib/server-clock'
import { formatClock } from './format-clock'

export function SessionTimer({
  className,
  startedAtMs,
}: Readonly<{ className?: string; startedAtMs: number | null }>) {
  const now = useServerNow()
  const text =
    now === null || startedAtMs === null
      ? '--:--'
      : formatClock(Math.floor(Math.max(0, now - startedAtMs) / 1000))

  return (
    <span className={`tabular-nums text-caption text-muted-foreground ${className ?? ''}`}>
      {text}
    </span>
  )
}
