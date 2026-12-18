import type { Draft, Effect, Event, QuestionModel } from '../_utils/answer-model'
import { getConnectionStatus } from '../_utils/connection-state'
import { readBackAnswer } from '../_utils/read-back-answer'
import { isCurrentRunner, runnerToken } from '../_utils/runner-exit'
import { isTakenOver } from '../_utils/session-takeover'
import { hasOpenSend } from '../_utils/unsaved-answers'

type ReadBackDeps = {
  sessionId: string
  isMultipleChoice: (questionId: string) => boolean
  /** True while a Submit, Save or Discard runs, or the timer submit started. */
  isBlocked: () => boolean
  isChanging: (questionId: string) => boolean
  dispatch: (questionId: string, event: Event) => Effect[]
  getModel: (questionId: string) => QuestionModel | undefined
  unknownIds: () => ReadonlySet<string>
  runPin: (questionId: string, pin: Draft, o: { ownsLock: boolean }) => Promise<void>
}

const OFFLINE = new Set(['offline', 'slow', 'signed-out'])

/**
 * Reads the stored answer of a question whose state is unknown and lets the model decide what it
 * means. The read owns the question's lock from issue until the read, and any pin it asks for,
 * ends. Nothing here polls, runs in an effect or listens for a reconnect.
 */
export function buildReadBack(deps: ReadBackDeps) {
  const { sessionId, dispatch } = deps

  function eligible(questionId: string): boolean {
    const model = deps.getModel(questionId)
    if (model?.state?.kind !== 'unknown' || model.resolving) return false
    if (!deps.isMultipleChoice(questionId) || deps.isBlocked()) return false
    if (OFFLINE.has(getConnectionStatus()) || isTakenOver(sessionId)) return false
    return !hasOpenSend(sessionId, questionId) && !deps.isChanging(questionId)
  }

  async function readBack(questionId: string): Promise<void> {
    if (!eligible(questionId)) return
    const token = runnerToken()
    const epoch = deps.getModel(questionId)?.epoch ?? 0
    dispatch(questionId, { type: 'lock' })
    try {
      const result = await readBackAnswer(sessionId, questionId)
      if (deps.isBlocked() || !isCurrentRunner(token) || isTakenOver(sessionId)) return
      const effects = dispatch(questionId, { type: 'readBack', epoch, result })
      const pin = effects.find((e): e is { pin: Draft } => 'pin' in e)
      if (pin) await deps.runPin(questionId, pin.pin, { ownsLock: false })
    } finally {
      dispatch(questionId, { type: 'unlock' })
    }
  }

  /** One read per question whose state is unknown. */
  function readBackUnknown(): void {
    for (const questionId of deps.unknownIds()) void readBack(questionId)
  }

  return { readBack, readBackUnknown }
}
