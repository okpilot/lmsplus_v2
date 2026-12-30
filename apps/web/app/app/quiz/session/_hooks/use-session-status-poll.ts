import { useRouter } from 'next/navigation'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { reportUrl } from '@/lib/constants/report-paths'
import { serverNow, useServerAnswer } from '@/lib/server-clock'
import { effectiveLimitSeconds, SESSION_GRACE_SECONDS } from '@/lib/session-deadline'
import type { ConfirmTimeOver } from '../../session-types'
import { parseStartedAt } from '../_utils/parse-started-at'
import { clearActiveSessionIfCurrent } from '../_utils/quiz-session-storage'
import {
  isCurrentRunner,
  isRunnerExiting,
  markRunnerExiting,
  runnerToken,
} from '../_utils/runner-exit'
import { sessionStatusSchema } from '../_utils/session-status-schema'
import { clearUnsent } from '../_utils/unsent-answers-clear'
import { armHardNavFallback } from './quiz-submit-handlers'

const SESSION_STATUS_POLL_MS = 10_000
const SESSION_STATUS_TIMEOUT_MS = 8_000
const UNAUTHORIZED_LIMIT = 2
const DEADLINE_FOLLOWUP_MS = 2_000

type PollResult =
  | { kind: 'ok'; extraSeconds: number; ended: boolean; now?: number }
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

function initialPollState(): PollState {
  return {
    inFlight: false,
    pendingTick: false,
    disposed: false,
    done: false,
    reloaded: false,
    unauthorized: 0,
    controller: null,
  }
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

function startRequest(): { controller: AbortController; timeout: number } {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), SESSION_STATUS_TIMEOUT_MS)
  controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })
  return { controller, timeout }
}

async function fetchStatus(sessionId: string, signal: AbortSignal): Promise<PollResult> {
  const url = `/api/internal-exam/session-status?sessionId=${sessionId}`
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

/**
 * Reload after a 403, repeated 401 or 404; the sessionStorage key bounds it to one reload per tab.
 * With `memoryFallback` (403, 401s) unavailable storage falls back to the in-memory guard.
 */
function reloadGuarded(state: PollState, sessionId: string, memoryFallback: boolean): boolean {
  const key = reloadKey(sessionId)
  if (storageHas(key)) return false
  if (!storageSet(key) && !memoryFallback) return false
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
    if (!reloadGuarded(state, ctx.sessionId, false)) state.done = true
    return
  }
  if (result.kind === 'denied') {
    if (result.status === 403 || state.unauthorized >= UNAUTHORIZED_LIMIT) {
      reloadGuarded(state, ctx.sessionId, true)
    }
    return
  }
  if (result.kind !== 'ok') return
  state.done = result.ended
  applyStatus(ctx, result)
}

/** The extra seconds go to the timer; an ended attempt goes to its report. */
function applyStatus(ctx: ApplyCtx, status: { extraSeconds: number; ended: boolean }): void {
  storageRemove(reloadKey(ctx.sessionId))
  ctx.setPolled(status.extraSeconds)
  if (!status.ended) return
  markRunnerExiting()
  clearActiveSessionIfCurrent(ctx.userId, ctx.sessionId)
  clearUnsent(ctx.userId, ctx.sessionId)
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
  const { controller, timeout } = startRequest()
  state.controller = controller
  try {
    const result = await fetchStatus(req.sessionId, controller.signal)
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

type DeadlinePlan = Readonly<{ delayMs: number; windowEndMs: number }>

function planDeadline(deadlineMs: number | null): DeadlinePlan | null {
  const now = serverNow()
  if (deadlineMs === null || now === null) return null
  const windowEndMs = deadlineMs + SESSION_GRACE_SECONDS * 1000
  return now > windowEndMs ? null : { delayMs: Math.max(0, deadlineMs - now), windowEndMs }
}

/**
 * Polls at the deadline, then every 2 s until the server grace ends, so a late extension lands
 * before the 10 s auto-submit. The 8 s request timeout fits inside the 10 s auto-submit.
 */
function startDeadline(plan: DeadlinePlan, tick: () => void) {
  let followUp: ReturnType<typeof setInterval> | undefined
  const deadline = setTimeout(() => {
    tick()
    followUp = setInterval(() => {
      const now = serverNow()
      if (now === null || now > plan.windowEndMs) clearInterval(followUp)
      else tick()
    }, DEADLINE_FOLLOWUP_MS)
  }, plan.delayMs)
  return () => {
    clearTimeout(deadline)
    clearInterval(followUp)
  }
}

/** Polls every 10 s and when the tab returns. */
function startPolling(state: PollState, tick: () => void) {
  const interval = setInterval(tick, SESSION_STATUS_POLL_MS)
  const onVisible = () => {
    if (!document.hidden) tick()
  }
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    state.disposed = true
    clearInterval(interval)
    document.removeEventListener('visibilitychange', onVisible)
    state.controller?.abort()
  }
}

function deadlineMsOf(
  startMs: number | null,
  timeLimitSeconds: number | null,
  extraSeconds: number,
): number | null {
  if (startMs === null || timeLimitSeconds === null) return null
  return startMs + effectiveLimitSeconds(timeLimitSeconds, extraSeconds) * 1000
}

/** One read for `ConfirmTimeOver`. `endMs` gives the end of the exam for the extra seconds. */
async function readTimeOver(
  ctx: ApplyCtx,
  endMs: (extraSeconds: number) => number | null,
  token: number,
): ReturnType<ConfirmTimeOver> {
  const { controller, timeout } = startRequest()
  try {
    const result = await fetchStatus(ctx.sessionId, controller.signal)
    // The finish action gives the reason why the attempt is not there.
    if (result.kind === 'gone') return 'over'
    if (result.kind !== 'ok') throw new Error('The status of the exam could not be read')
    if (isCurrentRunner(token) && !isRunnerExiting()) applyStatus(ctx, result)
    if (result.ended) return 'ended'
    const now = result.now ?? serverNow()
    if (now === null) throw new Error('The time of the server is not known')
    const end = endMs(result.extraSeconds)
    return end !== null && end <= now ? 'over' : 'running'
  } finally {
    clearTimeout(timeout)
  }
}

/** Report navigation: soft replace, then a hard-nav fallback cleared on unmount. */
function useReportReplace(): (url: string) => void {
  const router = useRouter()
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (fallbackTimer.current) clearTimeout(fallbackTimer.current)
    },
    [],
  )
  return (url) => {
    const token = runnerToken()
    router.replace(url)
    armHardNavFallback(fallbackTimer, url, () => isCurrentRunner(token))
  }
}

type PollingOptions = Readonly<{ ctx: ApplyCtx; enabled: boolean; deadlineMs: number | null }>

function useStatusPolling({ ctx, enabled, deadlineMs }: PollingOptions): void {
  const stateRef = useRef<PollState | null>(null)
  const serverAnswer = useServerAnswer(enabled)
  const tick = useEffectEvent((state: PollState, isDeadline: boolean) => {
    const onResult = (r: PollResult) => applyResult(ctx, state, r)
    return runTick(state, { sessionId: ctx.sessionId, onResult }, isDeadline)
  })
  useEffect(() => {
    if (!enabled) return
    const state = initialPollState()
    stateRef.current = state
    return startPolling(state, () => void tick(state, false))
  }, [enabled])
  // Planned again with each answer of the server: a timeout stands still while the device sleeps.
  useEffect(() => {
    const state = stateRef.current
    const plan = serverAnswer && planDeadline(deadlineMs)
    if (!enabled || !state || !plan) return
    const stop = startDeadline(plan, () => void tick(state, true))
    return () => {
      state.pendingTick = false
      stop()
    }
  }, [enabled, deadlineMs, serverAnswer])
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
export function useSessionStatusPoll(opts: PollOptions): {
  extraSeconds: number
  confirmTimeOver?: ConfirmTimeOver
} {
  const { userId, sessionId, enabled, initialExtraSeconds, startedAt } = opts
  const startMs = parseStartedAt(startedAt)
  const [polled, setPolledState] = useState(0)
  // Extra time only grows: a late answer with less is old.
  const mostPolledRef = useRef(0)
  const setPolled = (extra: number) => {
    mostPolledRef.current = Math.max(mostPolledRef.current, extra)
    setPolledState(mostPolledRef.current)
  }
  const extraSeconds = Math.max(polled, initialExtraSeconds)
  const endMs = (extra: number) => {
    const most = Math.max(extra, mostPolledRef.current, initialExtraSeconds)
    return deadlineMsOf(startMs, opts.timeLimitSeconds ?? null, most)
  }
  const deadlineMs = deadlineMsOf(startMs, opts.timeLimitSeconds ?? null, extraSeconds)
  const replace = useReportReplace()
  const ctx: ApplyCtx = { userId, sessionId, replace, setPolled }
  useStatusPolling({ ctx, enabled, deadlineMs })
  const confirmTimeOver: ConfirmTimeOver = (token) => readTimeOver(ctx, endMs, token)
  return { extraSeconds, confirmTimeOver: enabled ? confirmTimeOver : undefined }
}
