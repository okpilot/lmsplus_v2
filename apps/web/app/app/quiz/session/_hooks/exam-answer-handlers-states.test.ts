import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SaveOutcome } from '../_utils/progress-save'
import { buildExamAnswerHandlers } from './exam-answer-handlers'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

const Q1 = '00000000-0000-4000-a000-000000000011'
const A = { selectedOptionId: 'opt-a', responseTimeMs: 100 }

/** The real buffer behind the real handlers; only the sends are fake. */
function setup(initial: Record<string, typeof A> = { [Q1]: A }) {
  const buffer = renderHook(() =>
    useExamAnswerBuffer({
      getQuestionId: () => Q1,
      getAnswerStartTime: () => Date.now(),
      initialAnswers: initial,
    }),
  )
  const b = () => buffer.result.current
  const resendAccepted = vi.fn(async (): Promise<SaveOutcome | undefined> => 'saved')
  const handlers = buildExamAnswerHandlers({
    recordAnswer: (d) => b().recordAnswer(d),
    getQuestionId: () => Q1,
    getAnswer: (q) => b().answersRef.current.get(q),
    getAccepted: (q) => b().getAccepted(q),
    rollback: (q) => b().rollback(q),
    markSaved: (q, d) => b().markSaved(q, d),
    markSaving: (q) => b().markSaving(q),
    clearSaving: (q) => b().clearSaving(q),
    markAnswerState: (q, s) => b().markAnswerState(q, s),
    resendAccepted,
    release: vi.fn(),
    isUncertain: () => false,
  })
  const change = () => {
    act(() => b().startChange())
    act(() => {
      b().recordAnswer({ selectedOptionId: 'opt-b' })
    })
  }
  return { b, handlers, change, resendAccepted }
}

describe('exam answer states — the buffer and the handlers together', () => {
  it('C1: a change the student continued without stays continued after the stored answer is sent again and lands', async () => {
    const { b, handlers, change } = setup()
    change()
    await act(async () => {
      await handlers.onSkipped(Q1, { selectedOptionId: 'opt-b' })
    })
    expect(b().answerStates.get(Q1)).toEqual({ kind: 'continued', newId: 'opt-b', oldId: 'opt-a' })
    expect(b().savedIds.has(Q1)).toBe(true)
    expect(b().answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('A8: a refused change shows the saved answer as saved, with the state kept', () => {
    const { b, handlers, change } = setup()
    change()
    expect(b().savedIds.has(Q1)).toBe(false)
    act(() => handlers.onRejected(Q1, 'This session has already ended.'))
    expect(b().savedIds.has(Q1)).toBe(true)
    expect(b().answerStates.get(Q1)).toEqual({
      kind: 'refused',
      newId: 'opt-b',
      oldId: 'opt-a',
      reason: 'This session has already ended.',
    })
    expect(b().answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('A8: a refused first answer leaves no saved mark and no answer', () => {
    const { b, handlers } = setup({})
    act(() => {
      b().recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => handlers.onRejected(Q1))
    expect(b().savedIds.has(Q1)).toBe(false)
    expect(b().answers.has(Q1)).toBe(false)
    expect(b().answerStates.get(Q1)).toEqual({
      kind: 'refused',
      newId: 'opt-b',
      oldId: undefined,
      reason: undefined,
    })
  })

  it('a skipped change whose stored answer does not land again shows no saved mark', async () => {
    const { b, handlers, change, resendAccepted } = setup()
    resendAccepted.mockResolvedValue('failed')
    change()
    await act(async () => {
      await handlers.onSkipped(Q1, { selectedOptionId: 'opt-b' })
    })
    expect(b().savedIds.has(Q1)).toBe(false)
    expect(b().answerStates.get(Q1)?.kind).toBe('continued')
  })

  it('a new answer after a refusal clears the state', () => {
    const { b, handlers, change } = setup()
    change()
    act(() => handlers.onRejected(Q1, 'x'))
    act(() => b().startChange())
    expect(b().answerStates.size).toBe(0)
  })
})
