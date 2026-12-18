import type { AnswerInput } from '@/app/app/quiz/session/_utils/progress-save'

/** A typed save input for tests; fields the caller leaves out take fixed values. */
export function answerInput(
  partial: Pick<AnswerInput, 'questionId' | 'answer'> & Partial<AnswerInput>,
): AnswerInput {
  return {
    sessionId: 's1',
    deviceId: 'd1',
    timeSpentMs: 0,
    seq: 1,
    ...partial,
  }
}
