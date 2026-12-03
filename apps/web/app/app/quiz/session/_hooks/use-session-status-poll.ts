import { useRouter } from 'next/navigation'
import { useEffect, useEffectEvent, useState } from 'react'
import { reportUrl } from '@/lib/constants/report-paths'
import { clearActiveSessionIfCurrent } from '../_utils/quiz-session-storage'
import { isRunnerExiting, markRunnerExiting } from '../_utils/runner-exit'
import { sessionStatusSchema } from '../_utils/session-status-schema'

const SESSION_STATUS_POLL_MS = 10_000
const SESSION_STATUS_TIMEOUT_MS = 8_000
const UNAUTHORIZED_LIMIT = 2

type PollResult =
  | { kind: 'ok'; extraSeconds: number; ended: boolean }
  | { kind: 'denied'; status: 401 | 403 }
  | { kind: 'gone' }
  | { kind: 'ignored' }

type PollState = {
  inFlight: boolean
  done: boolean
  reloaded: boolean
  unauthorized: number
  controller: AbortController | null
}

function reloadKey(sessionId: string): string {
  return `session-status-reload:${sessionId}`
}

function storageHas(key: string): boolean {
  try {
    return sessionStorage.getItem(key) !== null
  } catch {
    return false
  }
}

function storageSet(key: string): void {
  try {
    sessionStorage.setItem(key, '1')
  } catch {
    // reload still happens once through the in-memory flag
  }
}

function storageRemove(key: string): void {
  try {
    sessionStorage.removeItem(key)
  } catch {
    // nothing stored to remove
  }
}

function startRequest(state: PollState): { controller: AbortController; timeout: number } {
  const controller = new AbortController()
  state.controller = controller
  const timeout = window.setTimeout(() => controller.abort(), SESSION_STATUS_TIMEOUT_MS)
  controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })
  return { controller, timeout }
}

async function fetchStatus(url: string, signal: AbortSignal): Promise<PollResult> {
  const res = await fetch(url, { signal, cache: 'no-store', credentials: 'same-origin' })
  if (res.status === 401 || res.status === 403) return { kind: 'denied', status: res.status }
  if (res.status === 404) return { kind: 'gone' }
  if (!res.ok) return { kind: 'ignored' }
  const parsed = sessionStatusSchema.safeParse(await res.json())
  return parsed.success ? { kind: 'ok', ...parsed.data } : { kind: 'ignored' }
}

function reloadRunner(state: PollState): void {
  if (state.reloaded) return
  state.reloaded = true
  markRunnerExiting()
  window.location.reload()
}

/** Reload after a 403 or repeated 401; the sessionStorage key bounds it to one reload per tab. */
function reloadGuarded(state: PollState, sessionId: string): void {
  const key = reloadKey(sessionId)
  if (storageHas(key)) return
  storageSet(key)
  reloadRunner(state)
}

/** One 10 s poll of the student's own exam status: extra time granted and attempt ended. */
export function useSessionStatusPoll({
  userId,
  sessionId,
  enabled,
  initialExtraSeconds,
}: Readonly<{
  userId: string
  sessionId: string
  enabled: boolean
  initialExtraSeconds: number
}>): { extraSeconds: number } {
  const router = useRouter()
  const [polled, setPolled] = useState(0)

  const apply = (state: PollState, result: PollResult) => {
    state.unauthorized =
      result.kind === 'denied' && result.status === 401 ? state.unauthorized + 1 : 0
    if (result.kind === 'gone') return reloadRunner(state)
    if (result.kind === 'denied') {
      if (result.status === 403 || state.unauthorized >= UNAUTHORIZED_LIMIT) {
        reloadGuarded(state, sessionId)
      }
      return
    }
    if (result.kind !== 'ok') return
    storageRemove(reloadKey(sessionId))
    setPolled(result.extraSeconds)
    if (!result.ended) return
    state.done = true
    markRunnerExiting()
    clearActiveSessionIfCurrent(userId, sessionId)
    router.replace(reportUrl('internal_exam', sessionId))
  }

  const tick = useEffectEvent(async (state: PollState) => {
    if (document.hidden || state.inFlight || state.done || isRunnerExiting()) return
    state.inFlight = true
    const { controller, timeout } = startRequest(state)
    try {
      const url = `/api/internal-exam/session-status?sessionId=${sessionId}`
      const result = await fetchStatus(url, controller.signal)
      if (controller.signal.aborted || isRunnerExiting()) return
      apply(state, result)
    } catch {
      if (!controller.signal.aborted) state.unauthorized = 0
    } finally {
      clearTimeout(timeout)
      if (state.controller === controller) state.inFlight = false
    }
  })

  useEffect(() => {
    if (!enabled) return
    const state: PollState = {
      inFlight: false,
      done: false,
      reloaded: false,
      unauthorized: 0,
      controller: null,
    }
    const id = setInterval(() => void tick(state), SESSION_STATUS_POLL_MS)
    return () => {
      clearInterval(id)
      state.controller?.abort()
    }
  }, [enabled])

  return { extraSeconds: Math.max(polled, initialExtraSeconds) }
}
