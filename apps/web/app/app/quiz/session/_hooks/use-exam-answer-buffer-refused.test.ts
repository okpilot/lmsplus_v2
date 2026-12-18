import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Event } from '../_utils/answer-model'
import type { AnswerState } from '../_utils/answer-state'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

const Q1 = '00000000-0000-4000-a000-000000000011'
const REASON = 'This session has already ended.'
const SAVED = { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 100 } }
const REFUSED: AnswerState = { kind: 'refused', newId: 'opt-b', oldId: 'opt-a', reason: REASON }
const CONTINUED: AnswerState = { kind: 'continued', newId: 'opt-b', oldId: 'opt-a' }
const UNKNOWN: AnswerState = {
  kind: 'unknown',
  acknowledged: { id: 'opt-a' },
  uncertain: [{ id: 'opt-b' }],
  reason: REASON,
}

function setup(
  initial: Record<string, { selectedOptionId: string; responseTimeMs: number }> = SAVED,
) {
  return renderHook(() =>
    useExamAnswerBuffer({
      sessionId: 'S1',
      getQuestionId: () => Q1,
      getAnswerStartTime: () => Date.now(),
      initialAnswers: initial,
    }),
  )
}

type Result = ReturnType<typeof setup>['result']

const draft = (id: string) => ({ selectedOptionId: id })
const send = (result: Result, id: string, seq: number, pin = false) =>
  result.current.dispatch(Q1, { type: 'sent', draft: draft(id), seq, pin })
const end = (result: Result, event: Event) => result.current.dispatch(Q1, event)
const REFUSAL = { reason: REASON, sameResult: false }

/** Opens a change on the saved answer and confirms opt-b; its send has seq 2. */
function changeToB(result: Result, seq = 2) {
  act(() => result.current.startChange())
  act(() => {
    result.current.recordAnswer({ selectedOptionId: 'opt-b' })
  })
  act(() => {
    send(result, 'opt-b', seq)
  })
}

/** The save of opt-b ends in a refusal that no throw preceded: refused, the saved answer is back. */
function refuseB(result: Result, seq = 2) {
  act(() => {
    end(result, { type: 'rejected', seq, refusal: { ...REFUSAL, sameResult: true } })
  })
}

function continueB(result: Result, seq = 2) {
  act(() => {
    end(result, { type: 'skipped', seq })
  })
}

/** A save call threw, then the server refused for a reason that says nothing about the input. */
function unknownB(result: Result, seq = 2) {
  act(() => {
    end(result, { type: 'thrown', seq })
    end(result, { type: 'rejected', seq, refusal: REFUSAL })
  })
}

describe('useExamAnswerBuffer — answer states', () => {
  it('starts empty and holds the state a refused save reported', () => {
    const { result } = setup()
    expect(result.current.answerStates.size).toBe(0)
    changeToB(result)
    refuseB(result)
    expect(result.current.answerStates.get(Q1)).toEqual(REFUSED)
  })

  it('keeps the state through the refusal and a closed change', () => {
    const { result } = setup()
    changeToB(result)
    refuseB(result)
    act(() => result.current.closeChange())
    expect(result.current.answerStates.get(Q1)).toEqual(REFUSED)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('clears a refused or continued state when a new change is opened', () => {
    const { result } = setup()
    changeToB(result)
    refuseB(result)
    act(() => result.current.startChange())
    expect(result.current.answerStates.size).toBe(0)
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => {
      send(result, 'opt-b', 3)
    })
    continueB(result, 3)
    expect(result.current.answerStates.get(Q1)).toEqual(CONTINUED)
    act(() => result.current.startChange())
    expect(result.current.answerStates.size).toBe(0)
  })

  it('keeps an unknown state when a change is opened or the saved answer is kept', () => {
    const { result } = setup()
    changeToB(result)
    unknownB(result)
    expect(result.current.answerStates.get(Q1)).toEqual(UNKNOWN)
    act(() => result.current.startChange())
    expect(result.current.answerStates.get(Q1)).toEqual(UNKNOWN)
    act(() => result.current.keepSaved())
    expect(result.current.answerStates.get(Q1)).toEqual(UNKNOWN)
  })

  it('clears a refused or continued state when the saved answer is kept', () => {
    const { result } = setup()
    changeToB(result)
    refuseB(result)
    act(() => result.current.keepSaved())
    expect(result.current.answerStates.size).toBe(0)
    act(() => result.current.startChange())
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => {
      send(result, 'opt-b', 3)
    })
    continueB(result, 3)
    expect(result.current.answerStates.get(Q1)).toEqual(CONTINUED)
    act(() => result.current.keepSaved())
    expect(result.current.answerStates.size).toBe(0)
  })

  it.each([
    ['refused', refuseB],
    ['continued', continueB],
    ['unknown', unknownB],
  ] as const)('clears a %s state when a new answer is recorded', (kind, ending) => {
    const { result } = setup({})
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    act(() => {
      send(result, 'opt-b', 2)
    })
    ending(result)
    expect(result.current.answerStates.size).toBe(1)
    // An unknown question keeps the answer on screen, so its change is opened first.
    if (kind === 'unknown') act(() => result.current.startChange())
    expect(result.current.answerStates.size).toBe(1)
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(result.current.answerStates.size).toBe(0)
  })

  it('keeps the state when a recording is refused and records nothing', () => {
    const { result } = setup()
    changeToB(result)
    refuseB(result)
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(result.current.answerStates.get(Q1)).toEqual(REFUSED)
  })

  it('clears a refused or unknown state when the buffered answer is saved', () => {
    const { result } = setup()
    changeToB(result)
    refuseB(result)
    act(() => {
      send(result, 'opt-a', 3, true)
      end(result, { type: 'saved', seq: 3 })
    })
    expect(result.current.answerStates.size).toBe(0)
    changeToB(result, 4)
    unknownB(result, 4)
    expect(result.current.answerStates.size).toBe(1)
    act(() => {
      end(result, { type: 'saved', seq: 4 })
    })
    expect(result.current.answerStates.size).toBe(0)
  })

  it('C1: keeps a continued state when the buffered answer is saved', () => {
    const { result } = setup()
    changeToB(result)
    continueB(result)
    act(() => {
      send(result, 'opt-a', 3, true)
      end(result, { type: 'saved', seq: 3 })
    })
    expect(result.current.answerStates.get(Q1)).toEqual(CONTINUED)
  })

  it('keeps the state when an older save ends after a newer send could still land', () => {
    const { result } = setup()
    changeToB(result)
    refuseB(result)
    act(() => {
      send(result, 'opt-x', 4)
      send(result, 'opt-y', 5)
      end(result, { type: 'saved', seq: 4 })
    })
    expect(result.current.answerStates.get(Q1)).toEqual(REFUSED)
  })
})
