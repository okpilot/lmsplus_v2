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
  return day !== null && day <= now.toISOString().slice(0, 10)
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

type PollState = {
  inFlight: boolean
  reloaded: boolean
  unauthorized: number
  controller: AbortController | null
}

function startRequest(state: PollState): { controller: AbortController; timeout: number } {
  const controller = new AbortController()
  state.controller = controller
  const timeout = window.setTimeout(() => controller.abort(), ENTRY_STATUS_TIMEOUT_MS)
  controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })
  return { controller, timeout }
}

function recordResult(state: PollState, result: PollResult | null): void {
  if (result?.kind !== 'unauthorized') {
    state.unauthorized = 0
    return
  }
  state.unauthorized = result.status === 401 ? state.unauthorized + 1 : UNAUTHORIZED_LIMIT
  if (state.unauthorized >= UNAUTHORIZED_LIMIT && !state.reloaded) {
    state.reloaded = true
    window.location.reload()
  }
}

async function runPoll(state: PollState, onOk: (map: Map<string, LiveEntryStatus>) => void) {
  state.inFlight = true
  const { controller, timeout } = startRequest(state)
  try {
    const result = await fetchEntryStatus(controller.signal)
    recordResult(state, result)
    if (result?.kind === 'ok') onOk(result.map)
  } catch {
    // Network and abort errors: the next tick retries.
  } finally {
    clearTimeout(timeout)
    if (state.controller === controller) state.inFlight = false
  }
}

/** One 10 s poll of the student's own entry status while any sitting row is not startable. */
export function useEntryStatusPoll(rows: AvailableInternalExam[]): AvailableInternalExam[] {
  const [live, setLive] = useState<Live | null>(null)
  const merged = live?.rows === rows ? applyEntryStatus(rows, live.map) : rows
  const enabled = needsPolling(merged)
  const state = useRef<PollState>({
    inFlight: false,
    reloaded: false,
    unauthorized: 0,
    controller: null,
  }).current

  const tick = useEffectEvent(async () => {
    if (document.hidden || state.inFlight) return
    if (!merged.some((r) => rowDue(r, new Date()))) return
    await runPoll(state, (map) => setLive({ rows, map }))
  })

  useEffect(() => {
    if (!enabled) return
    const id = setInterval(() => void tick(), ENTRY_STATUS_POLL_MS)
    return () => {
      clearInterval(id)
      state.controller?.abort()
    }
  }, [enabled, state])

  return merged
}
