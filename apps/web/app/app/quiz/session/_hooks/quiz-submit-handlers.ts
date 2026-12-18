import type { useRouter } from 'next/navigation'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import { reportUrl } from '@/lib/constants/report-paths'
import type { DraftAnswer } from '../../types'
import { getConnectionStatus } from '../_utils/connection-state'
import { resendUnsavedAnswers, type SendResult } from '../_utils/progress-sync-saves'
import { runnerToken } from '../_utils/runner-exit'
import { isTakenOver } from '../_utils/session-takeover'
import { blockingAnswers, failedAnswers, whenAnswersSettled } from '../_utils/unsaved-answers'
import { whenQueueIdle } from '../_utils/with-reconnect'
import { handleDiscardSession, handleSaveSession, handleSubmitSession } from './quiz-submit'

type AppRouterInstance = ReturnType<typeof useRouter>

/** Which finish-dialog action is currently in flight, or null when idle. */
export type QuizPendingAction = 'submit' | 'save' | 'discard' | null

/** If the post-submit soft navigation hasn't unmounted this component within this window,
 * hard-navigate to the report so the student is never stranded on "Submitting…". (#909) */
export const NAV_FALLBACK_MS = 4000

/** Deps shared by every handler builder — identity + the submitting/error/re-entry state. */
type BaseDeps = {
  userId: string
  sessionId: string
  router: AppRouterInstance
  setPendingAction: (v: QuizPendingAction) => void
  setError: (e: string | null) => void
  submitted: React.RefObject<boolean>
  inFlight: React.RefObject<boolean>
  /** Exam only: the flags the exam pipeline and its handlers share; study passes none. */
  gate?: SubmitGate
  /** Exam only: the questions whose state is unknown now. */
  unknownIds?: () => ReadonlySet<string>
  /** Exam only: true while a save call of the question threw and was not ruled out. */
  hasUncertain?: (questionId: string) => boolean
  /** Exam only: an answer is sent again, with its seq. */
  onSent?: (questionId: string, draft: Omit<DraftAnswer, 'responseTimeMs'>, seq: number) => void
  /** Exam only: a save call of a re-sent answer threw. */
  onThrown?: (questionId: string, seq: number) => void
  /** Exam only: how a re-sent answer ended, other than by Continue without it. */
  onEnd?: (questionId: string, result: SendResult) => void
  /** Exam only: an answer whose save the student continued without. */
  onSkipped?: (questionId: string, seq: number) => Promise<unknown>
}

/** Flags that say the exam must not issue reads and that a Submit, Save or Discard runs. */
export type SubmitGate = {
  submitted: React.RefObject<boolean>
  inFlight: React.RefObject<boolean>
  /** A Submit, Save or Discard shows as in flight. */
  busy: { current: boolean }
  /** The timer submit started; never reset. */
  timeUp: { current: boolean }
  blocked: () => boolean
}

/** A Submit that stopped to list the questions whose answer state is unknown. */
export type SubmitResult = 'listed'

/** Builds the per-action `{ router, setSubmitting, setError }` bundle handleSubmitSession /
 * handleSaveSession / handleDiscardSession expect, wiring the shared pendingAction + inFlight
 * re-entry lock. Exported standalone so its setSubmitting mapping is directly unit-testable. */
export function buildSharedFor(deps: BaseDeps) {
  return (action: Exclude<QuizPendingAction, null>) => ({
    router: deps.router,
    setSubmitting: (v: boolean) => {
      deps.setPendingAction(v ? action : null)
      if (deps.gate) deps.gate.busy.current = v
      // Reset the submit re-entry lock when the submit finishes without having
      // succeeded (on success, onSuccess sets submitted.current = true first, so
      // inFlight stays locked — terminal; on error, submitted is still false —
      // retryable). Scoped to 'submit' so a save/discard completion can never
      // reset an in-flight submit's lock (inFlight is only set by handleSubmit).
      if (!v && action === 'submit' && !deps.submitted.current) deps.inFlight.current = false
    },
    setError: deps.setError,
  })
}

type SubmitDeps = Parameters<typeof buildHandleSubmit>[0]

/** Runs the submit through handleSubmitSession, which finishes the session on the server. */
function dispatchSubmission({
  deps,
  sharedFor,
  answers,
  onSuccess,
  token,
}: {
  deps: SubmitDeps
  sharedFor: ReturnType<typeof buildSharedFor>
  answers: Map<string, DraftAnswer>
  onSuccess: () => void
  token: number
}) {
  return handleSubmitSession({
    userId: deps.userId,
    sessionId: deps.sessionId,
    answers,
    onSuccess,
    isExam: deps.isExam,
    examMode: deps.examMode,
    token,
    ...sharedFor('submit'),
  })
}

/** Shows the action as in flight, then waits for every queued save to settle, so the action
 * cannot reach Next.js's action queue ahead of them. */
async function waitForQueuedSaves(shared: ReturnType<ReturnType<typeof buildSharedFor>>) {
  shared.setSubmitting(true)
  shared.setError(null)
  await whenQueueIdle()
}

/** Arms a hard navigation to `url` unless the soft nav unmounts the caller first (#909). */
export function armHardNavFallback(
  timer: React.RefObject<ReturnType<typeof setTimeout> | null>,
  url: string,
  shouldAssign?: () => boolean,
) {
  if (timer.current) clearTimeout(timer.current)
  timer.current = setTimeout(() => {
    // Soft nav didn't unmount us → it was cancelled. Safe even after a slow-but-successful nav.
    if (!shouldAssign || shouldAssign()) window.location.assign(url)
  }, NAV_FALLBACK_MS)
}

/** Arms the hard-navigation fallback for a soft nav that never unmounts this component. */
function armNavFallback(deps: SubmitDeps) {
  armHardNavFallback(deps.navFallbackTimer, reportUrl(deps.examMode, deps.sessionId))
}

/** What a Submit press carries: `timeExpired` when the exam timer ended, which never stops on a message from the server. */
export type SubmitOptions = { timeExpired?: boolean }

export function buildHandleSubmit(
  deps: BaseDeps & {
    answersRef: React.RefObject<Map<string, DraftAnswer>>
    navFallbackTimer: React.RefObject<ReturnType<typeof setTimeout> | null>
    setShowFinishDialog: (v: boolean) => void
    isExam?: boolean
    examMode?: DbQuizMode
  },
) {
  const sharedFor = buildSharedFor(deps)
  return async function handleSubmit(opts?: SubmitOptions): Promise<SubmitResult | undefined> {
    const timeExpired = opts?.timeExpired === true
    if (timeExpired && deps.gate) deps.gate.timeUp.current = true
    if (deps.inFlight.current || deps.submitted.current) return
    deps.inFlight.current = true
    // Taken before the waits below: a question that turns unknown while they run counts as new.
    const unknownBefore = timeExpired ? undefined : new Set(deps.unknownIds?.() ?? [])
    // Taken at press: a runner that unmounts during the waits below must not navigate.
    const token = runnerToken()
    const onSuccess = () => {
      deps.submitted.current = true
      deps.setShowFinishDialog(false)
    }
    const shared = sharedFor('submit')
    await waitForQueuedSaves(shared)
    const go = await resendOrStop(deps, shared, { timeExpired, unknownBefore })
    if (go !== true) {
      deps.inFlight.current = false
      return go === 'listed' ? 'listed' : undefined
    }
    await dispatchSubmission({
      deps,
      sharedFor,
      answers: deps.answersRef.current,
      onSuccess,
      token,
    }).finally(() => {
      // If submit rejected/threw before any setSubmitting(false), release the re-entry lock
      // so the student can retry. On success onSuccess set submitted.current = true first, so
      // the lock intentionally stays engaged here (terminal — navigating to the report).
      if (!deps.submitted.current) deps.inFlight.current = false
    })
    if (deps.submitted.current) armNavFallback(deps)
  }
}

const UNSAVED_ANSWERS_ERROR =
  'Some answers have not saved yet. Check your connection and try again.'

type StopOpts = {
  /** The timer ended: no hold, and nothing but a lost session stops the action. */
  timeExpired?: boolean
  /** The student's Submit: a question whose state is unknown now and was not before stops it, to list. */
  unknownBefore?: ReadonlySet<string>
}

/**
 * Waits for pending answer saves, sends each failed one once, waits again, then decides in this
 * order: stop silently when the session is out (taken over or signed out) with an answer unsent
 * or a message from the server (the timer ignores the message); stop with 'listed' when a
 * question turned unknown; go on after the timer; stop when a failed answer blocks or the server
 * sent a message.
 */
async function resendOrStop(
  deps: BaseDeps,
  shared: ReturnType<ReturnType<typeof buildSharedFor>>,
  opts: StopOpts,
): Promise<boolean | SubmitResult> {
  const { sessionId } = deps
  const { timeExpired = false, unknownBefore } = opts
  let mapped: string | null = null
  await whenAnswersSettled(sessionId)
  await resendUnsavedAnswers({
    sessionId,
    noHold: timeExpired,
    onMappedError: (m) => {
      mapped = m
    },
    onSent: deps.onSent,
    onThrown: deps.onThrown,
    onEnd: deps.onEnd,
    onSkipped: deps.onSkipped,
  })
  await whenAnswersSettled(sessionId)
  // The takeover and sign-in overlays already explain why; no message behind them.
  const sessionOut = isTakenOver(sessionId) || getConnectionStatus() === 'signed-out'
  if (sessionOut && (failedAnswers(sessionId).length > 0 || (mapped !== null && !timeExpired))) {
    shared.setSubmitting(false)
    return false
  }
  const isNew = (id: string) => !unknownBefore?.has(id)
  if (unknownBefore && [...(deps.unknownIds?.() ?? [])].some(isNew)) {
    shared.setSubmitting(false)
    return 'listed'
  }
  if (timeExpired) return true
  // A failed send of an answer the server holds does not stop the action.
  const left = blockingAnswers(sessionId, deps.hasUncertain)
  if (left.length === 0 && mapped === null) return true
  shared.setError(mapped ?? UNSAVED_ANSWERS_ERROR)
  shared.setSubmitting(false)
  return false
}

export function buildHandleSave(deps: BaseDeps) {
  const sharedFor = buildSharedFor(deps)
  return async function handleSave() {
    const token = runnerToken()
    const shared = sharedFor('save')
    await waitForQueuedSaves(shared)
    if ((await resendOrStop(deps, shared, {})) !== true) return
    return handleSaveSession({ userId: deps.userId, sessionId: deps.sessionId, token, ...shared })
  }
}

export function buildHandleDiscard(deps: BaseDeps) {
  const sharedFor = buildSharedFor(deps)
  return async function handleDiscard() {
    const token = runnerToken()
    await waitForQueuedSaves(sharedFor('discard'))
    return handleDiscardSession({
      userId: deps.userId,
      sessionId: deps.sessionId,
      token,
      ...sharedFor('discard'),
    })
  }
}
