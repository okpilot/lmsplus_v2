import type { useRouter } from 'next/navigation'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import { reportUrl } from '@/lib/constants/report-paths'
import type { ConfirmTimeOver } from '../../session-types'
import type { DraftAnswer } from '../../types'
import { getConnectionStatus, isWaiting, subscribeConnection } from '../_utils/connection-state'
import { runnerToken } from '../_utils/runner-exit'
import { isTakenOver } from '../_utils/session-takeover'
import { whenQueueIdle } from '../_utils/with-reconnect'
import { handleDiscardSession, handleSaveSession, handleSubmitSession } from './quiz-submit'
import type { AnswerStore } from './use-answer-engine'

type AppRouterInstance = ReturnType<typeof useRouter>

/** Which finish-dialog action is currently in flight, or null when idle. */
export type QuizPendingAction = 'submit' | 'save' | 'discard' | null

/** The soft navigation to the report can be cancelled; after this time, a hard one follows. */
export const NAV_FALLBACK_MS = 4000

/** Deps shared by every handler builder — identity + the submitting/error/re-entry state. */
type BaseDeps = {
  userId: string
  sessionId: string
  router: AppRouterInstance
  setPendingAction: (v: QuizPendingAction) => void
  setError: (e: string | null) => void
  /** True when an action stopped because the connection was lost or slow. */
  setStopped: (v: boolean) => void
  submitted: React.RefObject<boolean>
  inFlight: React.RefObject<boolean>
}

type AnswerDeps = BaseDeps & {
  storeRef: React.RefObject<AnswerStore>
  /** Puts the refused answers that are still stored into the queue again. */
  sendRefused?: () => void
}

export function buildSharedFor(deps: BaseDeps) {
  return (action: Exclude<QuizPendingAction, null>) => ({
    router: deps.router,
    setSubmitting: (v: boolean) => {
      deps.setPendingAction(v ? action : null)
      // After a success `submitted` is true, so the lock stays. Only a submit sets the lock, so the
      // end of a save or a discard must not release it.
      if (!v && action === 'submit' && !deps.submitted.current) deps.inFlight.current = false
    },
    setError: deps.setError,
  })
}

type SubmitDeps = Parameters<typeof buildHandleSubmit>[0]

function dispatchSubmission({
  deps,
  sharedFor,
  answers,
  onSuccess,
  token,
  timeOver,
}: {
  deps: SubmitDeps
  sharedFor: ReturnType<typeof buildSharedFor>
  answers: Map<string, DraftAnswer>
  onSuccess: () => void
  token: number
  timeOver: boolean
}) {
  return handleSubmitSession({
    userId: deps.userId,
    sessionId: deps.sessionId,
    answers,
    onSuccess,
    isExam: deps.isExam,
    examMode: deps.examMode,
    token,
    timeOver,
    confirmTimeOver: deps.confirmTimeOver,
    ...sharedFor('submit'),
  })
}

/** Resolves true once every queued save has settled, or false as soon as the calls must wait. */
function queueIdleBeforeOutage(): Promise<boolean> {
  return new Promise((resolve) => {
    const end = (idle: boolean) => {
      unsubscribe()
      resolve(idle)
    }
    const check = () => {
      if (isWaiting(getConnectionStatus())) end(false)
    }
    const unsubscribe = subscribeConnection(check)
    check()
    void whenQueueIdle().then(() => end(true))
  })
}

type Shared = ReturnType<ReturnType<typeof buildSharedFor>>

/**
 * Shows the action as in flight, then waits for every queued save to settle, so the action cannot
 * reach Next.js's action queue ahead of them. False: the action stopped, because the connection is
 * lost or slow. A submit after the time is over never stops for that.
 */
async function waitForQueuedSaves(
  deps: BaseDeps,
  shared: Shared,
  timeOver = false,
): Promise<boolean> {
  shared.setSubmitting(true)
  shared.setError(null)
  deps.setStopped(false)
  if (timeOver) await whenQueueIdle()
  else if (!(await queueIdleBeforeOutage())) {
    deps.setStopped(true)
    shared.setSubmitting(false)
    return false
  }
  return true
}

/**
 * `waitForQueuedSaves` for an action that needs the answers. It also stops when the session is taken
 * over or signed out, and when an answer was refused during the wait. The screen shows each cause.
 * After the time is over it sends the refused answers one more time. The queue puts them before the submit.
 */
async function waitForAnswers(deps: AnswerDeps, shared: Shared, timeOver = false) {
  const refusedBefore = deps.storeRef.current.refusals.size
  if (!(await waitForQueuedSaves(deps, shared, timeOver))) return false
  if (timeOver) deps.sendRefused?.()
  const refused = !timeOver && deps.storeRef.current.refusals.size > refusedBefore
  const ended = isTakenOver(deps.sessionId) || getConnectionStatus() === 'signed-out'
  if (!refused && !ended) return true
  shared.setSubmitting(false)
  return false
}

/** The caller clears `timer` when it unmounts, so a soft navigation that works stops this one. */
export function armHardNavFallback(
  timer: React.RefObject<ReturnType<typeof setTimeout> | null>,
  url: string,
  shouldAssign?: () => boolean,
) {
  if (timer.current) clearTimeout(timer.current)
  timer.current = setTimeout(() => {
    if (!shouldAssign || shouldAssign()) window.location.assign(url)
  }, NAV_FALLBACK_MS)
}

function armNavFallback(deps: SubmitDeps) {
  armHardNavFallback(deps.navFallbackTimer, reportUrl(deps.examMode, deps.sessionId))
}

export function buildHandleSubmit(
  deps: AnswerDeps & {
    navFallbackTimer: React.RefObject<ReturnType<typeof setTimeout> | null>
    setShowFinishDialog: (v: boolean) => void
    isExam?: boolean
    examMode?: DbQuizMode
    confirmTimeOver?: ConfirmTimeOver
  },
) {
  const sharedFor = buildSharedFor(deps)
  return async function handleSubmit(timeOver = false) {
    if (deps.inFlight.current || deps.submitted.current) return
    deps.inFlight.current = true
    // Taken at press: a runner that unmounts during the waits below must not navigate.
    const token = runnerToken()
    const onSuccess = () => {
      deps.submitted.current = true
      deps.setShowFinishDialog(false)
    }
    if (!(await waitForAnswers(deps, sharedFor('submit'), timeOver))) return
    await dispatchSubmission({
      deps,
      sharedFor,
      answers: deps.storeRef.current.answers,
      onSuccess,
      token,
      timeOver,
    }).finally(() => {
      // A throw can come before setSubmitting(false): release the lock for a new try.
      if (!deps.submitted.current) deps.inFlight.current = false
    })
    if (deps.submitted.current) armNavFallback(deps)
  }
}

export function buildHandleSave(deps: AnswerDeps) {
  const sharedFor = buildSharedFor(deps)
  return async function handleSave() {
    const token = runnerToken()
    const shared = sharedFor('save')
    if (!(await waitForAnswers(deps, shared))) return
    return handleSaveSession({ userId: deps.userId, sessionId: deps.sessionId, token, ...shared })
  }
}

export function buildHandleDiscard(deps: BaseDeps) {
  const sharedFor = buildSharedFor(deps)
  return async function handleDiscard() {
    const token = runnerToken()
    if (!(await waitForQueuedSaves(deps, sharedFor('discard')))) return
    return handleDiscardSession({
      userId: deps.userId,
      sessionId: deps.sessionId,
      token,
      ...sharedFor('discard'),
    })
  }
}
