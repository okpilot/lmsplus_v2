import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AnswerState } from '../_utils/answer-state'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

const Q1 = '00000000-0000-4000-a000-000000000011'
const REASON = 'This session has already ended.'
const SAVED = { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 100 } }
const REFUSED: AnswerState = { kind: 'refused', newId: 'opt-b', oldId: 'opt-a', reason: REASON }
const CONTINUED: AnswerState = { kind: 'continued', newId: 'opt-b', oldId: 'opt-a' }
const UNKNOWN: AnswerState = { kind: 'unknown', newId: 'opt-b', oldId: 'opt-a', reason: REASON }

function setup(
  initial: Record<string, { selectedOptionId: string; responseTimeMs: number }> = SAVED,
) {
  return renderHook(() =>
    useExamAnswerBuffer({
      getQuestionId: () => Q1,
      getAnswerStartTime: () => Date.now(),
      initialAnswers: initial,
    }),
  )
}

describe('useExamAnswerBuffer — answer states', () => {
  it('starts empty and holds the state a refused save reported', () => {
    const { result } = setup()
    expect(result.current.answerStates.size).toBe(0)
    act(() => result.current.markAnswerState(Q1, REFUSED))
    expect(result.current.answerStates.get(Q1)).toEqual(REFUSED)
  })

  it('keeps the state through a rollback and a closed change', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.markAnswerState(Q1, REFUSED))
    act(() => {
      result.current.rollback(Q1)
    })
    act(() => result.current.closeChange())
    expect(result.current.answerStates.get(Q1)).toEqual(REFUSED)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('clears a refused or continued state when a new change is opened', () => {
    const { result } = setup()
    act(() => result.current.markAnswerState(Q1, REFUSED))
    act(() => result.current.startChange())
    expect(result.current.answerStates.size).toBe(0)
    act(() => result.current.markAnswerState(Q1, CONTINUED))
    act(() => result.current.startChange())
    expect(result.current.answerStates.size).toBe(0)
  })

  it('keeps an unknown state when a change is opened or the saved answer is kept', () => {
    const { result } = setup()
    act(() => result.current.markAnswerState(Q1, UNKNOWN))
    act(() => result.current.startChange())
    expect(result.current.answerStates.get(Q1)).toEqual(UNKNOWN)
    act(() => result.current.keepSaved())
    expect(result.current.answerStates.get(Q1)).toEqual(UNKNOWN)
  })

  it('clears a refused or continued state when the saved answer is kept', () => {
    const { result } = setup()
    act(() => result.current.markAnswerState(Q1, REFUSED))
    act(() => result.current.keepSaved())
    expect(result.current.answerStates.size).toBe(0)
    act(() => result.current.markAnswerState(Q1, CONTINUED))
    act(() => result.current.keepSaved())
    expect(result.current.answerStates.size).toBe(0)
  })

  it.each([REFUSED, CONTINUED, UNKNOWN])(
    'clears a $kind state when a new answer is recorded',
    (state) => {
      const { result } = setup({})
      act(() => result.current.markAnswerState(Q1, state))
      act(() => {
        result.current.recordAnswer({ selectedOptionId: 'opt-b' })
      })
      expect(result.current.answerStates.size).toBe(0)
    },
  )

  it('keeps the state when a recording is refused and records nothing', () => {
    const { result } = setup()
    act(() => result.current.markAnswerState(Q1, REFUSED))
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(result.current.answerStates.get(Q1)).toEqual(REFUSED)
  })

  it('clears a refused or unknown state when the buffered answer is saved', () => {
    const { result } = setup({})
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.markAnswerState(Q1, REFUSED))
    act(() => result.current.markSaved(Q1, { selectedOptionId: 'opt-b' }))
    expect(result.current.answerStates.size).toBe(0)
    act(() => result.current.markAnswerState(Q1, UNKNOWN))
    act(() => result.current.markSaved(Q1, { selectedOptionId: 'opt-b' }))
    expect(result.current.answerStates.size).toBe(0)
  })

  it('C1: keeps a continued state when the buffered answer is saved', () => {
    const { result } = setup({})
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.markAnswerState(Q1, CONTINUED))
    act(() => result.current.markSaved(Q1, { selectedOptionId: 'opt-b' }))
    expect(result.current.answerStates.get(Q1)).toEqual(CONTINUED)
  })

  it('keeps the state when an older save ends after a newer answer was recorded', () => {
    const { result } = setup({})
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.markAnswerState(Q1, REFUSED))
    act(() => result.current.markSaved(Q1, { selectedOptionId: 'opt-x' }))
    expect(result.current.answerStates.get(Q1)).toEqual(REFUSED)
  })
})
