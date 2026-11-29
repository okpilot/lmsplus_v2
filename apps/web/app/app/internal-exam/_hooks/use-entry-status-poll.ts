import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { z } from 'zod'
import { applyEntryStatus, type LiveEntryStatus } from '../_utils/apply-entry-status'
import type { AvailableInternalExam } from '../queries'

const ENTRY_STATUS_POLL_MS = 10_000
const ENTRY_STATUS_TIMEOUT_MS = 8_000
const UNAUTHORIZED_LIMIT = 2
const ENTRY_STATUS_URL = '/api/internal-exam/entry-status'

const ResponseSchema = z.array(
  z.object({
    id: z.string().min(1),
    admitted: z.boolean(),
    sittingStatus: z.enum(['scheduled', 'open']),
  }),
)

type Live = { rows: AvailableInternalExam[]; map: Map<string, LiveEntryStatus> }

function rowNeedsPolling(r: AvailableInternalExam): boolean {
  if (r.sitting === null) return false
  if (r.sitting.status === null) return false
  if (r.sitting.status === 'open') return !r.admitted
  return true
}

function needsPolling(rows: AvailableInternalExam[]): boolean {
  return rows.some(rowNeedsPolling)
}

function utcDay(iso: string): string | null {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().slice(0, 10)
}

function rowDue(r: AvailableInternalExam, now: Date): boolean {
  if (!rowNeedsPolling(r) || r.sitting === null) return false
  if (r.sitting.status === 'open') return true
  const day = utcDay(r.sitting.scheduledAt)
  return day !== null && day === now.toISOString().slice(0, 10)
}

type PollResult =
  | { kind: 'unauthorized'; status: number }
  | { kind: 'ok'; map: Map<string, LiveEntryStatus> }

async function fetchEntryStatus(signal: AbortSignal): Promise<PollResult | null> {
  const res = await fetch(ENTRY_STATUS_URL, {
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
  })
  if (res.status === 401 || res.status === 403) return { kind: 'unauthorized', status: res.status }
  if (!res.ok) return null
  const parsed = ResponseSchema.safeParse(await res.json())
  if (!parsed.success) return null
  return { kind: 'ok', map: new Map(parsed.data.map((e) => [e.id, e] as const)) }
}

/** One 10 s poll of the student's own entry status while any sitting row is not startable. */
export function useEntryStatusPoll(rows: AvailableInternalExam[]): AvailableInternalExam[] {
  const [live, setLive] = useState<Live | null>(null)
  const merged = live?.rows === rows ? applyEntryStatus(rows, live.map) : rows
  const enabled = needsPolling(merged)
  const inFlight = useRef(false)
  const reloaded = useRef(false)
  const unauthorized = useRef(0)
  const controllerRef = useRef<AbortController | null>(null)

  const tick = useEffectEvent(async () => {
    if (document.hidden || inFlight.current) return
    const now = new Date()
    if (!merged.some((r) => rowDue(r, now))) return
    inFlight.current = true
    const controller = new AbortController()
    controllerRef.current = controller
    const timeout = setTimeout(() => controller.abort(), ENTRY_STATUS_TIMEOUT_MS)
    controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })
    try {
      const result = await fetchEntryStatus(controller.signal)
      if (result?.kind === 'unauthorized') {
        unauthorized.current = result.status === 401 ? unauthorized.current + 1 : UNAUTHORIZED_LIMIT
        if (unauthorized.current >= UNAUTHORIZED_LIMIT && !reloaded.current) {
          reloaded.current = true
          window.location.reload()
        }
      } else {
        unauthorized.current = 0
      }
      if (result?.kind === 'ok') {
        setLive({ rows, map: result.map })
      }
    } catch {
      // Network and abort errors: the next tick retries.
    } finally {
      clearTimeout(timeout)
      if (controllerRef.current === controller) inFlight.current = false
    }
  })

  useEffect(() => {
    if (!enabled) return
    const id = setInterval(() => void tick(), ENTRY_STATUS_POLL_MS)
    return () => {
      clearInterval(id)
      controllerRef.current?.abort()
    }
  }, [enabled])

  return merged
}
