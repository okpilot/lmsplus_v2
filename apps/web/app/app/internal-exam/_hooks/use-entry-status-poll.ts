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
  return r.sitting.status === 'scheduled' || r.sitting.status === 'open'
}

function needsPolling(rows: AvailableInternalExam[]): boolean {
  return rows.some(rowNeedsPolling)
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
  paused: boolean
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
  if (state.unauthorized >= UNAUTHORIZED_LIMIT) reloadOnce(state)
}

function hasUnknownId(rows: AvailableInternalExam[], map: Map<string, LiveEntryStatus>): boolean {
  const known = new Set(rows.map((r) => r.id))
  return [...map.keys()].some((id) => !known.has(id))
}

function reloadOnce(state: PollState): void {
  if (state.reloaded) return
  state.reloaded = true
  window.location.reload()
}

async function runPoll(state: PollState, onOk: (map: Map<string, LiveEntryStatus>) => void) {
  state.inFlight = true
  const { controller, timeout } = startRequest(state)
  try {
    const result = await fetchEntryStatus(controller.signal)
    if (state.paused || controller.signal.aborted) return
    recordResult(state, result)
    if (result?.kind === 'ok') onOk(result.map)
  } catch {
    if (!controller.signal.aborted) state.unauthorized = 0
  } finally {
    clearTimeout(timeout)
    if (state.controller === controller) state.inFlight = false
  }
}

/** One 10 s poll of the student's own entry status while any scheduled or open sitting row is listed. */
export function useEntryStatusPoll(
  rows: AvailableInternalExam[],
  paused: boolean,
): AvailableInternalExam[] {
  const [live, setLive] = useState<Live | null>(null)
  const merged = live?.rows === rows ? applyEntryStatus(rows, live.map) : rows
  const enabled = needsPolling(merged)
  const state = useRef<PollState>({
    inFlight: false,
    reloaded: false,
    unauthorized: 0,
    paused,
    controller: null,
  }).current

  const tick = useEffectEvent(async () => {
    if (paused || document.hidden || state.inFlight) return
    await runPoll(state, (map) => {
      if (hasUnknownId(rows, map)) {
        reloadOnce(state)
        return
      }
      setLive({ rows, map })
    })
  })

  useEffect(() => {
    state.paused = paused
    if (paused) state.controller?.abort()
  }, [paused, state])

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
