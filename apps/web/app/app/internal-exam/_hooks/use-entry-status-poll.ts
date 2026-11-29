import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { z } from 'zod'
import { applyEntryStatus, type LiveEntryStatus } from '../_utils/apply-entry-status'
import type { AvailableInternalExam } from '../queries'

const ENTRY_STATUS_POLL_MS = 10_000
const ENTRY_STATUS_URL = '/api/internal-exam/entry-status'

const ResponseSchema = z.array(
  z.object({
    id: z.string().uuid(),
    admitted: z.boolean(),
    sittingStatus: z.enum(['scheduled', 'open']),
  }),
)

type Live = { rows: AvailableInternalExam[]; map: Map<string, LiveEntryStatus> }

function needsPolling(rows: AvailableInternalExam[]): boolean {
  return rows.some((r) => r.sitting !== null && !(r.sitting.status === 'open' && r.admitted))
}

/** One 10 s poll of the student's own entry status while any sitting row is not startable. */
export function useEntryStatusPoll(rows: AvailableInternalExam[]): AvailableInternalExam[] {
  const [live, setLive] = useState<Live | null>(null)
  const merged = live?.rows === rows ? applyEntryStatus(rows, live.map) : rows
  const enabled = needsPolling(merged)
  const inFlight = useRef(false)
  const reloaded = useRef(false)
  const controllerRef = useRef<AbortController | null>(null)

  const tick = useEffectEvent(async () => {
    if (document.hidden || inFlight.current) return
    inFlight.current = true
    const controller = new AbortController()
    controllerRef.current = controller
    try {
      const res = await fetch(ENTRY_STATUS_URL, {
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'same-origin',
      })
      if (res.status === 401 || res.status === 403) {
        if (!reloaded.current) {
          reloaded.current = true
          window.location.reload()
        }
        return
      }
      if (!res.ok) return
      const parsed = ResponseSchema.safeParse(await res.json())
      if (!parsed.success) return
      const map = new Map(parsed.data.map((e) => [e.id, e] as const))
      setLive({ rows, map })
    } catch {
      // Network and abort errors: the next tick retries.
    } finally {
      inFlight.current = false
    }
  })

  useEffect(() => {
    if (!enabled) return
    const id = setInterval(() => void tick(), ENTRY_STATUS_POLL_MS)
    return () => {
      clearInterval(id)
      controllerRef.current?.abort()
      inFlight.current = false
    }
  }, [enabled])

  return merged
}
