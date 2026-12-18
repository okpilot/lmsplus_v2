import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

const Q1 = '00000000-0000-4000-a000-000000000011'
const REFUSAL = { reason: 'That question is not part of this session.', sameResult: true }

function setup() {
  return renderHook(() =>
    useExamAnswerBuffer({
      sessionId: 'S1',
      getQuestionId: () => Q1,
      getAnswerStartTime: () => Date.now(),
      initialAnswers: { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 100 } },
    }),
  )
}

type Result = ReturnType<typeof setup>['result']

const send = (result: Result, id: string, seq: number) =>
  result.current.dispatch(Q1, {
    type: 'sent',
    draft: { selectedOptionId: id },
    seq,
    pin: false,
  })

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

  it('keeps the saved answer shown as saved after a refused change puts it back', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(result.current.savedIds.has(Q1)).toBe(false)
    act(() => {
      send(result, 'opt-b', 2)
      result.current.dispatch(Q1, { type: 'rejected', seq: 2, refusal: REFUSAL })
    })
    expect(result.current.answers.get(Q1)).toEqual({
      selectedOptionId: 'opt-a',
      responseTimeMs: 100,
    })
    expect(result.current.savedIds.has(Q1)).toBe(true)
  })

  it('closes the change when a refusal put the saved answer back on the question that was changing', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    act(() => {
      // The answer is written while the change stays open: the refusal then closes it.
      result.current.dispatch(Q1, {
        type: 'record',
        answer: { selectedOptionId: 'opt-b', responseTimeMs: 1 },
      })
      send(result, 'opt-b', 2)
      result.current.dispatch(Q1, { type: 'rejected', seq: 2, refusal: REFUSAL })
    })
    expect(result.current.changingId).toBeNull()
  })
})

describe('useExamAnswerBuffer — an older save ends after a newer answer', () => {
  it('acknowledges the older draft and sets no saved mark while the newer send could still land', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => {
      send(result, 'opt-a', 1)
      send(result, 'opt-b', 2)
      result.current.dispatch(Q1, { type: 'saved', seq: 1 })
    })
    expect(result.current.savedIds.has(Q1)).toBe(false)
    act(() => {
      result.current.dispatch(Q1, { type: 'rejected', seq: 2, refusal: REFUSAL })
    })
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('sets the mark when the saved draft is still the buffered answer', () => {
    const { result } = setup()
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => {
      send(result, 'opt-b', 2)
      result.current.dispatch(Q1, { type: 'saved', seq: 2 })
    })
    expect(result.current.savedIds.has(Q1)).toBe(true)
  })
})
