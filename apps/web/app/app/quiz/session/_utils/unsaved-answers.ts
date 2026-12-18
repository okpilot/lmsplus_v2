import type { AnswerInput } from './progress-save'

type Entry = {
  input: AnswerInput
  failed: boolean
  /** The send repeats an answer the server already stored. */
  accepted?: boolean
  /** The student continued without the send; it waits for the stored answer to be sent again. */
  skipped?: boolean
}

const entries = new Map<string, Map<string, Entry>>()
let waiters: Array<{ sessionId: string; resolve: () => void }> = []

function pending(sessionId: string): boolean {
  return [...(entries.get(sessionId)?.values() ?? [])].some((entry) => !entry.failed)
}

function wakeWaiters() {
  const ready = waiters.filter((w) => !pending(w.sessionId))
  waiters = waiters.filter((w) => pending(w.sessionId))
  for (const w of ready) w.resolve()
}

/** @internal Test-only reset for the module-level state. */
export function _resetUnsavedAnswers() {
  entries.clear()
  wakeWaiters()
}

type SendKey = { sessionId: string; questionId: string; input: AnswerInput }

/** Records `input` as the latest answer send for the question and clears its failed mark. */
export function trackAnswerSend(opts: SendKey & { accepted?: boolean }): void {
  const forSession = entries.get(opts.sessionId) ?? new Map<string, Entry>()
  forSession.set(opts.questionId, { input: opts.input, failed: false, accepted: opts.accepted })
  entries.set(opts.sessionId, forSession)
}

/** Records how a send ended (`settled`: saved, or rejected for good); ignored unless it is still the latest send for the question. */
export function settleAnswerSend(opts: SendKey & { settled: boolean }): void {
  const forSession = entries.get(opts.sessionId)
  const entry = forSession?.get(opts.questionId)
  if (!forSession || !entry || entry.input !== opts.input) return
  if (opts.settled) forSession.delete(opts.questionId)
  else entry.failed = true
  wakeWaiters()
}

/** Marks the latest send as skipped: not failed, not settled, until the stored answer is sent again or released. */
export function skipAnswerSend(opts: SendKey): void {
  const entry = entries.get(opts.sessionId)?.get(opts.questionId)
  if (entry && entry.input === opts.input) entry.skipped = true
}

/** Settles a skipped send that has no stored answer to send again. */
export function releaseSkippedAnswer(sessionId: string, questionId: string): void {
  const forSession = entries.get(sessionId)
  if (!forSession?.get(questionId)?.skipped) return
  forSession.delete(questionId)
  wakeWaiters()
}

/** Forgets every send of the session. */
export function clearUnsavedAnswers(sessionId: string): void {
  entries.delete(sessionId)
  wakeWaiters()
}

/** Resolves once no send of the session is pending; a failed send is not pending. */
export function whenAnswersSettled(sessionId: string): Promise<void> {
  if (!pending(sessionId)) return Promise.resolve()
  return new Promise((resolve) => {
    waiters.push({ sessionId, resolve })
  })
}

type FailedAnswer = {
  questionId: string
  input: AnswerInput
  accepted?: boolean
}

function failedEntries(sessionId: string): FailedAnswer[] {
  return [...(entries.get(sessionId) ?? [])]
    .filter(([, entry]) => entry.failed)
    .map(([questionId, entry]) => ({
      questionId,
      input: entry.input,
      accepted: entry.accepted,
    }))
}

/** The session's answers whose latest save failed. */
export function failedAnswers(sessionId: string): FailedAnswer[] {
  return failedEntries(sessionId)
}

/** True when the question's open send repeats an answer the server already stored (a pin). */
export function isAcceptedSend(sessionId: string, questionId: string): boolean {
  return entries.get(sessionId)?.get(questionId)?.accepted === true
}

/** True while the question has a send that is pending, failed or skipped. */
export function hasOpenSend(sessionId: string, questionId: string): boolean {
  return entries.get(sessionId)?.has(questionId) === true
}

/**
 * The failed answers that Finish and Save for Later must not go past: a failed send of an answer
 * the server already stored is not one, unless `hasUncertain` says a save call of the question threw.
 */
export function blockingAnswers(
  sessionId: string,
  hasUncertain?: (questionId: string) => boolean,
): FailedAnswer[] {
  return failedEntries(sessionId).filter(
    (answer) => !answer.accepted || hasUncertain?.(answer.questionId),
  )
}
