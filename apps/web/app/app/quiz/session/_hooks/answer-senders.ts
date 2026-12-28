import { checkAnswer } from '../../actions/check-answer'
import { checkNonMcAnswer } from '../../actions/check-non-mc-answer'
import { isDisplayableProgressError } from '../../actions/progress-error-messages'
import type { AnswerFeedback } from '../../types'
import { withTakeoverCheck } from '../_utils/claim-quiz-device'
import { getConnectionStatus } from '../_utils/connection-state'
import { clampTimeSpent, type SaveResult } from '../_utils/progress-save'
import { getQuizDeviceId } from '../_utils/quiz-device-id'
import { checkHold, isFinalRefusal } from '../_utils/refused-save'
import { isTakenOver } from '../_utils/session-takeover'
import type { UnsentAnswer } from '../_utils/unsent-answers'
import { withReconnect } from '../_utils/with-reconnect'

export type Answer = UnsentAnswer['answer']

export type AnswerToSend = UnsentAnswer & {
  questionId: string
  /** True for the last send before an automatic submit. */
  isLastSend?: boolean
}

export type SendOutcome =
  | { kind: 'checked'; feedback: AnswerFeedback }
  /** `stale`: the server has a newer answer. */
  | { kind: 'saved' | 'stale' }
  /** The answer ends here. `final`: false when a send after a new page can succeed. */
  | { kind: 'refused'; message?: string; final: boolean }

export type AnswerSender = {
  /** True when the screen waits for the outcome. */
  waits: boolean
  /** Never rejects. Sends before its first `await`. */
  send: (input: AnswerToSend) => Promise<SendOutcome>
}

const GENERIC_CHECK_ERROR = 'Failed to check answer. Please try again.'

/** The text for a failed check: the mapped server text, else the general one. */
export function checkErrorMessage(err: unknown): string {
  return err instanceof Error && isDisplayableProgressError(err.message)
    ? err.message
    : GENERIC_CHECK_ERROR
}

async function callCheck(questionType: AnswerFeedback['questionType'], payload: unknown) {
  if (questionType !== 'multiple_choice') return checkNonMcAnswer(payload)
  const r = await checkAnswer(payload)
  return r.success ? { ...r, questionType } : r
}

async function runCheck(sessionId: string, input: AnswerToSend): Promise<AnswerFeedback> {
  const { questionId, questionType, answer, responseTimeMs } = input
  const payload = {
    questionId,
    sessionId,
    deviceId: getQuizDeviceId(),
    timeSpentMs: clampTimeSpent(responseTimeMs),
    ...answer,
  }
  const r = await withTakeoverCheck(sessionId, () =>
    withReconnect(() => callCheck(questionType, payload), checkHold()),
  )
  if (!r.success) throw new Error(r.error)
  if (r.questionType !== questionType) throw new Error('check failed')
  const { success: _success, ...feedback } = r
  return feedback
}

/** Practice: the server checks the answer and gives feedback. */
export function checkSender(sessionId: string): AnswerSender {
  return {
    waits: true,
    async send(input) {
      try {
        return { kind: 'checked', feedback: await runCheck(sessionId, input) }
      } catch (err) {
        // The sign-in and takeover overlays already explain these two.
        if (getConnectionStatus() === 'signed-out' || isTakenOver(sessionId)) {
          return { kind: 'refused', final: false }
        }
        const final = err instanceof Error && isFinalRefusal(err.message)
        return { kind: 'refused', message: checkErrorMessage(err), final }
      }
    },
  }
}

/** Exams: a background save without feedback. */
export function saveSender(
  save: (answer: Answer, recorded: AnswerToSend) => Promise<SaveResult | undefined>,
): AnswerSender {
  return {
    waits: false,
    async send(input) {
      const r = await save(input.answer, input)
      if (!r) return { kind: 'refused', final: true }
      if (r.outcome !== 'refused') return { kind: r.outcome }
      return { kind: 'refused', message: r.message, final: r.final }
    },
  }
}
