'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import type { DailyActivity } from '@/lib/queries/analytics'
import { formatUtc } from '@/lib/utils/format-utc'
import { HeatmapCell } from './heatmap-cell'
import { HeatmapHeader } from './heatmap-header'
import { useDragScroll } from './use-drag-scroll'

type ActivityHeatmapProps = {
  /** The day of the server in UTC, as an ISO date. */
  today: string
  data: DailyActivity[]
}

const MIN_MONTH_OFFSET = -11
const MAX_MONTH_OFFSET = 0

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: pre-existing; split when next edited (#1619)
export function ActivityHeatmap({ today, data }: Readonly<ActivityHeatmapProps>) {
  const now = useMemo(() => new Date(today), [today])
  const [offset, setOffset] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)

  const viewDate = useMemo(
    () => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)),
    [now, offset],
  )

  const year = viewDate.getUTCFullYear()
  const month = viewDate.getUTCMonth() + 1
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const monthStr = String(month).padStart(2, '0')
  const monthName = formatUtc(viewDate, { month: 'long' })
  const monthNameShort = formatUtc(viewDate, { month: 'short' })

  const isCurrentMonth = offset === MAX_MONTH_OFFSET
  const todayDay = isCurrentMonth ? now.getUTCDate() : -1

  const activityByDay = useMemo(() => {
    const map = new Map<number, { total: number; correct: number; incorrect: number }>()
    const prefix = `${year}-${monthStr}-`
    for (const entry of data) {
      if (entry.day.startsWith(prefix)) {
        const day = Number.parseInt(entry.day.slice(8, 10), 10)
        map.set(day, { total: entry.total, correct: entry.correct, incorrect: entry.incorrect })
      }
    }
    return map
  }, [data, year, monthStr])

  const isFutureDay = useCallback(
    (day: number) => (offset < 0 ? false : day > now.getUTCDate()),
    [offset, now],
  )

  const goBack = useCallback(() => setOffset((o) => Math.max(o - 1, MIN_MONTH_OFFSET)), [])
  const goForward = useCallback(() => setOffset((o) => Math.min(o + 1, MAX_MONTH_OFFSET)), [])

  // Auto-scroll to today, or to start when month changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: offset triggers scroll reset on month navigation
  useEffect(() => {
    const container = scrollRef.current
    if (!container) return
    if (todayDay >= 1) {
      const todayEl = container.children[todayDay - 1] as HTMLElement | undefined
      todayEl?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' })
    } else {
      container.scrollLeft = 0
    }
  }, [todayDay, offset])

  useDragScroll(scrollRef)

  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1)

  return (
    <Card>
      <CardContent>
        <HeatmapHeader
          monthName={monthName}
          monthNameShort={monthNameShort}
          year={year}
          isCurrentMonth={isCurrentMonth}
          atMinOffset={offset <= MIN_MONTH_OFFSET}
          onBack={goBack}
          onForward={goForward}
        />
        <div
          ref={scrollRef}
          className="flex cursor-grab select-none gap-1 overflow-x-auto overflow-y-hidden py-1 scrollbar-hide active:cursor-grabbing sm:gap-1.5"
        >
          {days.map((day) => {
            const activity = activityByDay.get(day)
            return (
              <HeatmapCell
                key={day}
                day={day}
                total={activity?.total ?? 0}
                correct={activity?.correct ?? 0}
                incorrect={activity?.incorrect ?? 0}
                isFuture={isFutureDay(day)}
                isToday={day === todayDay}
              />
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
