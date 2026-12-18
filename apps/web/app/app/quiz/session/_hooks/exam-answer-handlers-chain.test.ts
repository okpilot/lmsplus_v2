import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { answerInput } from '@/lib/test-support/answer-input'
import { endsWith, Q1, SESSION, setupExam } from '@/lib/test-support/exam-answer-harness'
import type { SendHooks, SendResult } from '../_utils/progress-sync-saves'
import {
  _resetUnsavedAnswers,
  releaseSkippedAnswer,
  skipAnswerSend,
  trackAnswerSend,
  whenAnswersSettled,
} from '../_utils/unsaved-answers'

const Q7 = '00000000-0000-4000-a000-000000000077'
const A = { selectedOptionId: 'opt-a', responseTimeMs: 100 }
const SAME_RESULT = { reason: 'That question is not part of this session.', sameResult: true }

beforeEach(() => {
  _resetUnsavedAnswers()
})

/** A change of Q7 from opt-a to opt-b is sent with seq 2. */
function changedQ7(o: Parameters<typeof setupExam>[0]) {
  const t = setupExam({ ...o, initial: { [Q7]: A } })
  act(() => {
    t.b().dispatch(Q7, { type: 'record', answer: { selectedOptionId: 'opt-b', responseTimeMs: 1 } })
    t.b().dispatch(Q7, { type: 'sent', draft: { selectedOptionId: 'opt-b' }, seq: 2, pin: false })
  })
  return t
}

describe('buildExamAnswerHandlers — refused change with a stored answer', () => {
  it('puts the stored answer back, shows it as saved and frees the question', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('rejected', { refusal: SAME_RESULT }),
    })
    await t.change('opt-b')
    expect(t.b().answers.get(Q1)).toEqual(A)
    expect(t.b().savedIds.has(Q1)).toBe(true)
    expect(t.clearSaving).toHaveBeenCalledWith(Q1)
    expect(t.resendAccepted).not.toHaveBeenCalled()
  })
})

describe('buildExamAnswerHandlers — skipped change', () => {
  it('keeps the question saving until the stored answer is sent again, and shows no cue when that send fails', async () => {
    let finish: (outcome: 'failed') => void = () => undefined
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('skipped'),
      resendAccepted: (_q, _d, hooks: SendHooks | undefined) =>
        new Promise<SendResult>((resolve) => {
          hooks?.onSent?.(9)
          finish = (outcome) => resolve({ outcome, seq: 9 })
        }),
    })
    await t.change('opt-b')
    expect(t.clearSaving).not.toHaveBeenCalled()
    await act(async () => {
      finish('failed')
    })
    await t.flush()
    expect(t.clearSaving).toHaveBeenCalledWith(Q1)
    expect(t.b().savedIds.has(Q1)).toBe(false)
  })
})

describe('buildExamAnswerHandlers — the same reconcilers for Finish', () => {
  it('sends the stored answer again for the named question', async () => {
    const t = changedQ7({ resendAccepted: (_q, d, h) => endsWith('saved')(d, h) })
    await act(async () => {
      await t.handlers.onSkipped(Q7, 2)
    })
    expect(t.resendAccepted).toHaveBeenCalledWith(
      Q7,
      { selectedOptionId: 'opt-a' },
      expect.any(Object),
    )
    expect(t.b().answers.get(Q7)?.selectedOptionId).toBe('opt-a')
    expect(t.b().savedIds.has(Q7)).toBe(true)
  })
})

describe('buildExamAnswerHandlers — a skipped send that is not tracked again', () => {
  it('releases the question when the send again returns no outcome, so Finish does not wait', async () => {
    const t = changedQ7({ resendAccepted: async () => undefined })
    await act(async () => {
      await t.handlers.onSkipped(Q7, 2)
    })
    expect(t.release).toHaveBeenCalledWith(Q7)
    expect(t.b().savedIds.has(Q7)).toBe(false)
  })

  it('releases the question when the send again throws', async () => {
    const t = changedQ7({
      resendAccepted: async () => {
        throw new Error('network')
      },
    })
    await act(async () => {
      await t.handlers.onSkipped(Q7, 2).catch(() => undefined)
    })
    expect(t.release).toHaveBeenCalledWith(Q7)
  })

  it('releases after a saved send too', async () => {
    const t = changedQ7({ resendAccepted: (_q, d, h) => endsWith('saved')(d, h) })
    await act(async () => {
      await t.handlers.onSkipped(Q7, 2)
    })
    expect(t.b().savedIds.has(Q7)).toBe(true)
    expect(t.release).toHaveBeenCalledWith(Q7)
  })
})

describe('buildExamAnswerHandlers — Finish after a skipped send that is not tracked again', () => {
  it('lets whenAnswersSettled resolve', async () => {
    const input = answerInput({ questionId: Q7, answer: { selectedOptionId: 'opt-b' } })
    trackAnswerSend({ sessionId: SESSION, questionId: Q7, input })
    skipAnswerSend({ sessionId: SESSION, questionId: Q7, input })
    const t = changedQ7({ resendAccepted: async () => undefined })
    t.release.mockImplementation((q: string) => releaseSkippedAnswer(SESSION, q))
    let settled = false
    void whenAnswersSettled(SESSION).then(() => {
      settled = true
    })
    await t.flush()
    expect(settled).toBe(false)
    await act(async () => {
      await t.handlers.onSkipped(Q7, 2)
    })
    await t.flush()
    expect(settled).toBe(true)
  })
})
