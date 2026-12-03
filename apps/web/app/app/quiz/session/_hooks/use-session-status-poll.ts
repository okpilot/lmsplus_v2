import { useRouter } from 'next/navigation'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { reportUrl } from '@/lib/constants/report-paths'
import { effectiveLimitSeconds } from '@/lib/session-deadline'
import { parseStartedAt } from '../_utils/parse-started-at'
import { clearActiveSessionIfCurrent } from '../_utils/quiz-session-storage'
import {
  isCurrentRunner,
  isRunnerExiting,
  markRunnerExiting,
  runnerToken,
} from '../_utils/runner-exit'
import { sessionStatusSchema } from '../_utils/session-status-schema'
import { armHardNavFallback } from './quiz-submit-handlers'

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
  pendingTick: boolean
  disposed: boolean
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

function storageSet(key: string): boolean {
  try {
    sessionStorage.setItem(key, '1')
    return true
  } catch {
    return false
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

/** Reload after a 403, repeated 401 or 404; the sessionStorage key bounds it to one reload per tab. */
function reloadGuarded(state: PollState, sessionId: string): boolean {
  const key = reloadKey(sessionId)
  if (storageHas(key) || !storageSet(key)) return false
  reloadRunner(state)
  return true
}

type ApplyCtx = Readonly<{
  userId: string
  sessionId: string
  replace: (url: string) => void
  setPolled: (extraSeconds: number) => void
}>

function applyResult(ctx: ApplyCtx, state: PollState, result: PollResult): void {
  state.unauthorized =
    result.kind === 'denied' && result.status === 401 ? state.unauthorized + 1 : 0
  if (result.kind === 'gone') {
    if (!reloadGuarded(state, ctx.sessionId)) state.done = true
    return
  }
  if (result.kind === 'denied') {
    if (result.status === 403 || state.unauthorized >= UNAUTHORIZED_LIMIT) {
      reloadGuarded(state, ctx.sessionId)
    }
    return
  }
  if (result.kind !== 'ok') return
  storageRemove(reloadKey(ctx.sessionId))
  ctx.setPolled(result.extraSeconds)
  if (!result.ended) return
  state.done = true
  markRunnerExiting()
  clearActiveSessionIfCurrent(ctx.userId, ctx.sessionId)
  ctx.replace(reportUrl('internal_exam', ctx.sessionId))
}

type TickRequest = Readonly<{ sessionId: string; onResult: (result: PollResult) => void }>

async function runTick(state: PollState, req: TickRequest, isDeadline: boolean): Promise<void> {
  if (state.disposed || (document.hidden && !isDeadline) || state.done || isRunnerExiting()) return
  if (state.inFlight) {
    if (isDeadline) state.pendingTick = true
    return
  }
  state.inFlight = true
  const { controller, timeout } = startRequest(state)
  try {
    const url = `/api/internal-exam/session-status?sessionId=${req.sessionId}`
    const result = await fetchStatus(url, controller.signal)
    if (controller.signal.aborted || isRunnerExiting()) return
    req.onResult(result)
  } catch {
    if (!controller.signal.aborted) state.unauthorized = 0
  } finally {
    clearTimeout(timeout)
    if (state.controller === controller) state.inFlight = false
    if (state.pendingTick && !state.disposed) {
      state.pendingTick = false
      void runTick(state, req, true)
    }
  }
}

/**
 * Polls every 10 s, once at the deadline (null: none) and when the tab returns. The 8 s request
 * timeout fits inside the 10 s auto-submit; the server adds 30 s grace.
 */
function startPolling(
  state: PollState,
  tick: (isDeadline: boolean) => void,
  deadlineDelayMs: number | null,
) {
  const interval = setInterval(() => tick(false), SESSION_STATUS_POLL_MS)
  const deadline = deadlineDelayMs === null ? null : setTimeout(() => tick(true), deadlineDelayMs)
  const onVisible = () => {
    if (!document.hidden) tick(false)
  }
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    state.disposed = true
    clearInterval(interval)
    if (deadline !== null) clearTimeout(deadline)
    document.removeEventListener('visibilitychange', onVisible)
    state.controller?.abort()
  }
}

function deadlineMsOf(
  startedAt: string | undefined,
  timeLimitSeconds: number | null,
  extraSeconds: number,
): number | null {
  if (timeLimitSeconds === null) return null
  return parseStartedAt(startedAt) + effectiveLimitSeconds(timeLimitSeconds, extraSeconds) * 1000
}

type PollOptions = Readonly<{
  userId: string
  sessionId: string
  enabled: boolean
  initialExtraSeconds: number
  startedAt?: string
  timeLimitSeconds?: number | null
}>

/** Student's own exam status: extra time granted and attempt ended. */
export function useSessionStatusPoll(opts: PollOptions): { extraSeconds: number } {
  const { userId, sessionId, enabled, initialExtraSeconds, startedAt } = opts
  const timeLimitSeconds = opts.timeLimitSeconds ?? null
  const router = useRouter()
  const [polled, setPolled] = useState(0)
  const extraSeconds = Math.max(polled, initialExtraSeconds)
  const deadlineMs = deadlineMsOf(startedAt, timeLimitSeconds, extraSeconds)
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const replace = (url: string) => {
    const token = runnerToken()
    router.replace(url)
    armHardNavFallback(fallbackTimer, url, () => isCurrentRunner(token))
  }
  const tick = useEffectEvent((state: PollState, isDeadline: boolean) =>
    runTick(
      state,
      {
        sessionId,
        onResult: (r) => applyResult({ userId, sessionId, replace, setPolled }, state, r),
      },
      isDeadline,
    ),
  )
  useEffect(
    () => () => {
      if (fallbackTimer.current) clearTimeout(fallbackTimer.current)
    },
    [],
  )
  useEffect(() => {
    if (!enabled) return
    const state: PollState = {
      inFlight: false,
      pendingTick: false,
      disposed: false,
      done: false,
      reloaded: false,
      unauthorized: 0,
      controller: null,
    }
    const delay = deadlineMs === null ? null : Math.max(0, deadlineMs - Date.now())
    return startPolling(state, (isDeadline) => void tick(state, isDeadline), delay)
  }, [enabled, deadlineMs])
  return { extraSeconds }
}
