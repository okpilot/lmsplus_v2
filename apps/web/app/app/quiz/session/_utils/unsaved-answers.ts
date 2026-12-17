type Entry = {
  input: unknown
  failed: boolean
  /** The send repeats an answer the server already stored. */
  accepted?: boolean
  /** The student continued without the send; it waits for the stored answer to be sent again. */
  skipped?: boolean
  /** A save call of the question threw: the server may hold an answer the screen does not show. */
  uncertain?: boolean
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

type SendKey = { sessionId: string; questionId: string; input: unknown }

/** Records `input` as the latest answer send for the question and clears its failed mark. */
export function trackAnswerSend(opts: SendKey & { accepted?: boolean }): void {
  const forSession = entries.get(opts.sessionId) ?? new Map<string, Entry>()
  const uncertain = forSession.get(opts.questionId)?.uncertain
  forSession.set(opts.questionId, {
    input: opts.input,
    failed: false,
    accepted: opts.accepted,
    ...(uncertain && { uncertain }),
  })
  entries.set(opts.sessionId, forSession)
}

/** Marks the latest send as uncertain: its save call threw. It stays until the entry settles. */
export function markAnswerUncertain(opts: SendKey): void {
  const entry = entries.get(opts.sessionId)?.get(opts.questionId)
  if (entry && entry.input === opts.input) entry.uncertain = true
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
  input: unknown
  accepted?: boolean
  /** A save call of the question threw and nothing settled it since. */
  uncertain?: boolean
}

function failedEntries(sessionId: string): FailedAnswer[] {
  return [...(entries.get(sessionId) ?? [])]
    .filter(([, entry]) => entry.failed)
    .map(([questionId, entry]) => ({
      questionId,
      input: entry.input,
      accepted: entry.accepted,
      uncertain: entry.uncertain,
    }))
}

/** The session's answers whose latest save failed. */
export function failedAnswers(sessionId: string): FailedAnswer[] {
  return failedEntries(sessionId)
}

/**
 * True while a save call of the question threw and no save settled it since. Keyed by question
 * only, on purpose: an over-approximation lands on 'unknown', the safe side. Read it before the
 * entry is settled or released.
 */
export function isAnswerUncertain(sessionId: string, questionId: string): boolean {
  return entries.get(sessionId)?.get(questionId)?.uncertain === true
}

/** The failed answers that Finish and Save for Later must not go past: a failed send of an answer the server already stored is not one, unless a save call of the question threw. */
export function blockingAnswers(sessionId: string): FailedAnswer[] {
  return failedEntries(sessionId)
    .filter((answer) => !answer.accepted || answer.uncertain)
    .map(({ questionId, input, accepted }) => ({ questionId, input, accepted }))
}
