import type { useRouter } from 'next/navigation'
import type { QuizMode as DbQuizMode } from '@/lib/constants/exam-modes'
import { reportUrl } from '@/lib/constants/report-paths'
import type { DraftAnswer } from '../../types'
import { getConnectionStatus } from '../_utils/connection-state'
import { resendUnsavedAnswers } from '../_utils/progress-sync-saves'
import { runnerToken } from '../_utils/runner-exit'
import { isTakenOver } from '../_utils/session-takeover'
import { whenQueueIdle } from '../_utils/with-reconnect'
import { handleDiscardSession, handleSaveSession, handleSubmitSession } from './quiz-submit'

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
  submitted: React.RefObject<boolean>
  inFlight: React.RefObject<boolean>
  /** Exam only: removes an answer the server rejected from the local buffer. */
  dropAnswer?: (questionId: string) => void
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
  deps: BaseDeps & {
    answersRef: React.RefObject<Map<string, DraftAnswer>>
    navFallbackTimer: React.RefObject<ReturnType<typeof setTimeout> | null>
    setShowFinishDialog: (v: boolean) => void
    isExam?: boolean
    examMode?: DbQuizMode
  },
) {
  const sharedFor = buildSharedFor(deps)
  return async function handleSubmit() {
    if (deps.inFlight.current || deps.submitted.current) return
    deps.inFlight.current = true
    // Taken at press: a runner that unmounts during the waits below must not navigate.
    const token = runnerToken()
    const onSuccess = () => {
      deps.submitted.current = true
      deps.setShowFinishDialog(false)
    }
    const shared = sharedFor('submit')
    await waitForQueuedSaves(shared)
    if (!(await resendOrStop(deps, shared))) {
      deps.inFlight.current = false
      return
    }
    await dispatchSubmission({
      deps,
      sharedFor,
      answers: deps.answersRef.current,
      onSuccess,
      token,
    }).finally(() => {
      // A throw can come before setSubmitting(false): release the lock for a new try.
      if (!deps.submitted.current) deps.inFlight.current = false
    })
    if (deps.submitted.current) armNavFallback(deps)
  }
}

const UNSAVED_ANSWERS_ERROR =
  'Some answers have not saved yet. Check your connection and try again.'

/** Re-sends failed answer saves; stops the save when one still fails or the server sent a message. */
async function resendOrStop(deps: BaseDeps, shared: ReturnType<ReturnType<typeof buildSharedFor>>) {
  let mapped: string | null = null
  const saved = await resendUnsavedAnswers({
    sessionId: deps.sessionId,
    onMappedError: (m) => {
      mapped = m
    },
    onRejected: deps.dropAnswer,
  })
  if (saved && mapped === null) return true
  // The takeover and sign-in overlays already explain why; no message behind them.
  if (!isTakenOver(deps.sessionId) && getConnectionStatus() !== 'signed-out') {
    shared.setError(mapped ?? UNSAVED_ANSWERS_ERROR)
  }
  shared.setSubmitting(false)
  return false
}

export function buildHandleSave(deps: BaseDeps) {
  const sharedFor = buildSharedFor(deps)
  return async function handleSave() {
    const token = runnerToken()
    const shared = sharedFor('save')
    await waitForQueuedSaves(shared)
    if (!(await resendOrStop(deps, shared))) return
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
