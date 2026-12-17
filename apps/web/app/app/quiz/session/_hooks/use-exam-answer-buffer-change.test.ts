import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

const Q1 = '00000000-0000-4000-a000-000000000011'
const Q2 = '00000000-0000-4000-a000-000000000022'

function setup(initial: Record<string, { selectedOptionId: string; responseTimeMs: number }>) {
  return renderHook(() =>
    useExamAnswerBuffer({
      getQuestionId: () => Q1,
      getAnswerStartTime: () => Date.now(),
      initialAnswers: initial,
    }),
  )
}

const SAVED = { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 100 } }

describe('useExamAnswerBuffer — change a confirmed answer', () => {
  it('replaces the confirmed answer once a change is started and a new option is confirmed', () => {
    const { result } = setup(SAVED)
    act(() => result.current.startChange())
    expect(result.current.changingId).toBe(Q1)
    let recorded = false
    act(() => {
      recorded = result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(recorded).toBe(true)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-b')
    expect(result.current.answers.size).toBe(1)
  })

  it('closes the change after the new answer is recorded, so a second record does not overwrite', () => {
    const { result } = setup(SAVED)
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    let again = true
    act(() => {
      again = result.current.recordAnswer({ selectedOptionId: 'opt-c' })
    })
    expect(again).toBe(false)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-b')
    expect(result.current.changingId).toBeNull()
  })

  it('keeps the saved answer and records nothing when the change is kept', () => {
    const { result } = setup(SAVED)
    act(() => result.current.startChange())
    act(() => result.current.keepSaved())
    let recorded = true
    act(() => {
      recorded = result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(recorded).toBe(false)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
    expect(result.current.changingId).toBeNull()
  })

  it('does not overwrite a confirmed answer when no change was started', () => {
    const { result } = setup(SAVED)
    let recorded = true
    act(() => {
      recorded = result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(recorded).toBe(false)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('restores the last stored answer when a changed answer is rolled back', () => {
    const { result } = setup(SAVED)
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.rollback(Q1))
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('restores the newest stored answer after a change was saved and a second change is rolled back', () => {
    const { result } = setup(SAVED)
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.markSaved(Q1))
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-c' })
    })
    act(() => result.current.rollback(Q1))
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-b')
  })

  it('removes an answer on rollback when none was ever stored', () => {
    const { result } = setup({})
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
    act(() => result.current.rollback(Q1))
    expect(result.current.answers.has(Q1)).toBe(false)
  })

  it('leaves other questions untouched when one question is rolled back', () => {
    const { result } = setup({
      ...SAVED,
      [Q2]: { selectedOptionId: 'opt-x', responseTimeMs: 1 },
    })
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => result.current.rollback(Q1))
    expect(result.current.answers.get(Q2)?.selectedOptionId).toBe('opt-x')
    expect(result.current.answers.size).toBe(2)
  })
})

describe('useExamAnswerBuffer — saving marks', () => {
  it('holds a question in savingIds from markSaving until clearSaving', () => {
    const { result } = setup(SAVED)
    act(() => result.current.markSaving(Q1))
    expect(result.current.savingIds.has(Q1)).toBe(true)
    act(() => result.current.clearSaving(Q1))
    expect(result.current.savingIds.has(Q1)).toBe(false)
  })

  it('closes an open change when the question on screen changes', () => {
    let id = Q1
    const { result } = renderHook(() =>
      useExamAnswerBuffer({
        getQuestionId: () => id,
        getAnswerStartTime: () => Date.now(),
        initialAnswers: SAVED,
      }),
    )
    act(() => result.current.startChange())
    id = Q2
    act(() => result.current.closeChange())
    expect(result.current.changingId).toBeNull()
    id = Q1
    let recorded = true
    act(() => {
      recorded = result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(recorded).toBe(false)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })
})

describe('useExamAnswerBuffer — isChanging', () => {
  it('is true for the question while its change is open and false once it closes', () => {
    const { result } = setup(SAVED)
    expect(result.current.isChanging(Q1)).toBe(false)
    act(() => result.current.startChange())
    expect(result.current.isChanging(Q1)).toBe(true)
    act(() => result.current.closeChange())
    expect(result.current.isChanging(Q1)).toBe(false)
  })
})
