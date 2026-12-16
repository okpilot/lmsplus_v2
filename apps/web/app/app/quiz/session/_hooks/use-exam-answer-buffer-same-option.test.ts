import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

const Q1 = '00000000-0000-4000-a000-000000000011'

function setup() {
  return renderHook(() =>
    useExamAnswerBuffer({
      getQuestionId: () => Q1,
      getAnswerStartTime: () => Date.now(),
      initialAnswers: { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 100 } },
    }),
  )
}

describe('useExamAnswerBuffer — confirm the saved option again', () => {
  it('records nothing and closes the change', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    let recorded = true
    act(() => {
      recorded = result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })
    expect(recorded).toBe(false)
    expect(result.current.changingId).toBeNull()
    expect(result.current.answers.get(Q1)).toEqual({
      selectedOptionId: 'opt-a',
      responseTimeMs: 100,
    })
  })

  it('keeps the saved answer shown as saved after a rollback of a refused change', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(result.current.savedIds.has(Q1)).toBe(false)
    let back: unknown
    act(() => {
      back = result.current.rollback(Q1)
    })
    expect(back).toEqual({ selectedOptionId: 'opt-a', responseTimeMs: 100 })
    act(() => result.current.markSaved(Q1))
    expect(result.current.savedIds.has(Q1)).toBe(true)
  })

  it('closes the change when a rolled-back question was the one changing', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    act(() => {
      result.current.rollback(Q1)
    })
    expect(result.current.changingId).toBeNull()
  })
})

describe('useExamAnswerBuffer — an older save ends after a newer answer', () => {
  it('stores the older draft as accepted and sets no saved mark', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.markSaved(Q1, { selectedOptionId: 'opt-a' }))
    expect(result.current.savedIds.has(Q1)).toBe(false)
    act(() => {
      result.current.rollback(Q1)
    })
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('sets the mark when the saved draft is still the buffered answer', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.markSaved(Q1, { selectedOptionId: 'opt-b' }))
    expect(result.current.savedIds.has(Q1)).toBe(true)
  })
})
