import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

const Q1 = '00000000-0000-4000-a000-000000000011'
const SAVED = { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 100 } }

function setup() {
  return renderHook(() =>
    useExamAnswerBuffer({
      sessionId: 'S1',
      getQuestionId: () => Q1,
      getAnswerStartTime: () => Date.now(),
      initialAnswers: SAVED,
    }),
  )
}

/** A stored A, a change to B whose save was skipped: A is back, not known to be saved. */
function rolledBackToA(result: ReturnType<typeof setup>['result']) {
  act(() => result.current.startChange())
  act(() => {
    result.current.recordAnswer({ selectedOptionId: 'opt-b' })
  })
  // Continue without it: the stored answer is back on screen, not known to be saved.
  act(() => {
    result.current.dispatch(Q1, {
      type: 'sent',
      draft: { selectedOptionId: 'opt-b' },
      seq: 2,
      pin: false,
    })
    result.current.dispatch(Q1, { type: 'skipped', seq: 2 })
  })
}

describe('useExamAnswerBuffer — a stored answer that is not known to be saved', () => {
  it('sends it again when the same option is confirmed in a new change', () => {
    const { result } = setup()
    rolledBackToA(result)
    expect(result.current.savedIds.has(Q1)).toBe(false)
    act(() => result.current.startChange())
    let recorded = false
    act(() => {
      recorded = result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })
    expect(recorded).toBe(true)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('sends nothing once the re-send of it has landed', () => {
    const { result } = setup()
    rolledBackToA(result)
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })
    act(() => {
      result.current.dispatch(Q1, {
        type: 'sent',
        draft: { selectedOptionId: 'opt-a' },
        seq: 3,
        pin: false,
      })
      result.current.dispatch(Q1, { type: 'saved', seq: 3 })
    })
    expect(result.current.savedIds.has(Q1)).toBe(true)
    act(() => result.current.startChange())
    let recorded = true
    act(() => {
      recorded = result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })
    expect(recorded).toBe(false)
  })

  it('stays not saved after Keep saved answer', () => {
    const { result } = setup()
    rolledBackToA(result)
    act(() => result.current.startChange())
    act(() => result.current.keepSaved())
    expect(result.current.savedIds.has(Q1)).toBe(false)
  })
})
