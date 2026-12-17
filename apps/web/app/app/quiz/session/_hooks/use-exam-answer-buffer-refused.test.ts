import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

const Q1 = '00000000-0000-4000-a000-000000000011'
const REASON = 'This session has already ended.'
const SAVED = { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 100 } }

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

describe('useExamAnswerBuffer — refused reasons', () => {
  it('starts empty and holds the reason a refused save reported', () => {
    const { result } = setup()
    expect(result.current.refused.size).toBe(0)
    act(() => result.current.markRefused(Q1, REASON))
    expect(result.current.refused.get(Q1)).toBe(REASON)
  })

  it('keeps the reason through a rollback and a closed change', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.markRefused(Q1, REASON))
    act(() => {
      result.current.rollback(Q1)
    })
    act(() => result.current.closeChange())
    expect(result.current.refused.get(Q1)).toBe(REASON)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('clears the reason when a new change is opened', () => {
    const { result } = setup()
    act(() => result.current.markRefused(Q1, REASON))
    act(() => result.current.startChange())
    expect(result.current.refused.size).toBe(0)
  })

  it('clears the reason when the saved answer is kept', () => {
    const { result } = setup()
    act(() => result.current.markRefused(Q1, REASON))
    act(() => result.current.keepSaved())
    expect(result.current.refused.size).toBe(0)
  })

  it('clears the reason when a new answer is recorded', () => {
    const { result } = setup({})
    act(() => result.current.markRefused(Q1, REASON))
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(result.current.refused.size).toBe(0)
  })

  it('keeps the reason when a recording is refused and records nothing', () => {
    const { result } = setup()
    act(() => result.current.markRefused(Q1, REASON))
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(result.current.refused.get(Q1)).toBe(REASON)
  })

  it('clears the reason when the buffered answer is saved', () => {
    const { result } = setup({})
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.markRefused(Q1, REASON))
    act(() => result.current.markSaved(Q1, { selectedOptionId: 'opt-b' }))
    expect(result.current.refused.size).toBe(0)
  })

  it('keeps the reason when an older save ends after a newer answer was recorded', () => {
    const { result } = setup({})
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.markRefused(Q1, REASON))
    act(() => result.current.markSaved(Q1, { selectedOptionId: 'opt-x' }))
    expect(result.current.refused.get(Q1)).toBe(REASON)
  })
})
