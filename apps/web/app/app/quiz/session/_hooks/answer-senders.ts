import { checkAnswer } from '../../actions/check-answer'
import { checkNonMcAnswer } from '../../actions/check-non-mc-answer'
import { isDisplayableProgressError } from '../../actions/progress-error-messages'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import { withTakeoverCheck } from '../_utils/claim-quiz-device'
import { getConnectionStatus } from '../_utils/connection-state'
import { clampTimeSpent, type SaveOutcome } from '../_utils/progress-save'
import { getQuizDeviceId } from '../_utils/quiz-device-id'
import { isTakenOver } from '../_utils/session-takeover'
import { withReconnect } from '../_utils/with-reconnect'

export type Answer = Omit<DraftAnswer, 'responseTimeMs'>

export type AnswerToSend = {
  questionId: string
  questionType: AnswerFeedback['questionType']
  answer: Answer
  responseTimeMs: number
}

export type SendOutcome =
  | { kind: 'checked'; feedback: AnswerFeedback }
  | { kind: 'saved' }
  /** The answer ends here. No message: another part of the screen shows it. */
  | { kind: 'refused'; message?: string }
  /** Not final: signed out, taken over, a failed save, or the server has a newer answer. */
  | { kind: 'kept' }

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
    withReconnect(() => callCheck(questionType, payload)),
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
          return { kind: 'kept' }
        }
        return { kind: 'refused', message: checkErrorMessage(err) }
      }
    },
  }
}

/** Exams: a background save without feedback. `save` shows its own error text. */
export function saveSender(
  save: (answer: Answer) => Promise<SaveOutcome | undefined>,
): AnswerSender {
  return {
    waits: false,
    async send({ answer }) {
      const outcome = await save(answer)
      if (outcome === 'saved') return { kind: 'saved' }
      return outcome === 'rejected' ? { kind: 'refused' } : { kind: 'kept' }
    },
  }
}
