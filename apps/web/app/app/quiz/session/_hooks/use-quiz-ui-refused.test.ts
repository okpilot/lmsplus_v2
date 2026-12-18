import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AnswerFeedback } from '../../types'
import type { AnswerState } from '../_utils/answer-state'
import { useQuizUI } from './use-quiz-ui'

const REASON = 'This session has already ended.'
const REFUSED: AnswerState = { kind: 'refused', newId: 'b', oldId: 'a', reason: REASON }
const FIRST: AnswerState = { kind: 'refused', newId: 'b', reason: REASON }
const CONTINUED: AnswerState = { kind: 'continued', newId: 'b', oldId: 'a' }
const UNKNOWN: AnswerState = {
  kind: 'unknown',
  acknowledged: { id: 'a' },
  uncertain: [{ id: 'b' }],
  reason: REASON,
}
const QUESTION_IDS = ['q1', 'q2', 'q3']

function savedAnswers(entries: Record<string, string>) {
  return new Map(
    Object.entries(entries).map(([id, opt]) => [id, { selectedOptionId: opt, responseTimeMs: 1 }]),
  )
}

type Props = Parameters<typeof useQuizUI>[0]

function baseProps(extra: Record<string, unknown> = {}) {
  return {
    feedback: new Map<string, AnswerFeedback>(),
    currentIndex: 0,
    questionId: 'q1',
    answers: savedAnswers({ q1: 'a' }),
    isExam: true,
    changeCount: 0,
    questionIds: QUESTION_IDS,
    answerStates: new Map([['q1', REFUSED]]),
    ...extra,
  } as unknown as Props
}

function render(extra: Record<string, unknown> = {}) {
  return renderHook((props: Props) => useQuizUI(props), { initialProps: baseProps(extra) })
}

describe('useQuizUI — a refused change', () => {
  it('flags the question without any pick, and lists it apart from unconfirmed picks', () => {
    const { result } = render()
    expect([...result.current.unconfirmedIds]).toEqual(['q1'])
    expect([...result.current.refusedIds]).toEqual(['q1'])
    expect(result.current.refusedNumbers).toEqual([1])
    expect(result.current.unconfirmedNumbers).toEqual([])
  })

  it('shows the refused notice at once, with the reason and that a saved answer exists', () => {
    const { result } = render()
    expect(result.current.unconfirmedNotice).toEqual({ state: REFUSED })
  })

  it('carries the state of a refused first answer, which has no earlier answer', () => {
    const { result } = render({ answers: new Map(), answerStates: new Map([['q1', FIRST]]) })
    expect(result.current.unconfirmedNotice).toEqual({ state: FIRST })
  })

  it('wins over the changed notice of a pick on the same question', () => {
    const { result } = render()
    act(() => result.current.handleSelectionChange('b'))
    act(() => result.current.markWarned())
    expect(result.current.unconfirmedNotice).toEqual({ state: REFUSED })
    expect(result.current.unconfirmedNumbers).toEqual([])
    expect(result.current.refusedNumbers).toEqual([1])
  })

  it('shows no notice while a change of the question is open', () => {
    const { result } = render({ changing: true })
    expect(result.current.unconfirmedNotice).toBeNull()
  })

  it('shows no notice on a question that was not refused, but still flags the refused one', () => {
    const { result } = render({ currentIndex: 1, questionId: 'q2' })
    expect(result.current.unconfirmedNotice).toBeNull()
    expect([...result.current.refusedIds]).toEqual(['q1'])
  })

  it('shows nothing once the refused reason is cleared', () => {
    const { result, rerender } = render()
    rerender(baseProps({ answerStates: new Map() }))
    expect(result.current.unconfirmedNotice).toBeNull()
    expect(result.current.unconfirmedIds.size).toBe(0)
    expect(result.current.refusedNumbers).toEqual([])
  })

  it('reports nothing in study mode', () => {
    const { result } = render({ isExam: false })
    expect(result.current.unconfirmedNotice).toBeNull()
    expect(result.current.unconfirmedIds.size).toBe(0)
    expect(result.current.refusedNumbers).toEqual([])
  })

  it('lists a refused first answer apart from a refused change', () => {
    const { result } = render({
      answers: savedAnswers({ q1: 'a' }),
      answerStates: new Map([
        ['q1', REFUSED],
        ['q3', FIRST],
      ]),
    })
    expect(result.current.refusedNumbers).toEqual([1])
    expect(result.current.refusedFirstNumbers).toEqual([3])
  })
})

describe('useQuizUI — a change the student continued without', () => {
  it('flags the question, lists it with the refused changes and carries its state', () => {
    const { result } = render({ answerStates: new Map([['q1', CONTINUED]]) })
    expect([...result.current.unconfirmedIds]).toEqual(['q1'])
    expect([...result.current.refusedIds]).toEqual(['q1'])
    expect(result.current.refusedNumbers).toEqual([1])
    expect(result.current.unconfirmedNumbers).toEqual([])
    expect(result.current.unconfirmedNotice).toEqual({ state: CONTINUED })
  })

  it('lists a first answer continued without apart from a change', () => {
    const first: AnswerState = { kind: 'continued', newId: 'b' }
    const { result } = render({ answers: new Map(), answerStates: new Map([['q1', first]]) })
    expect(result.current.refusedNumbers).toEqual([])
    expect(result.current.refusedFirstNumbers).toEqual([1])
  })
})

describe('useQuizUI — an answer that may or may not have been recorded', () => {
  it('flags the question, lists it apart from refused answers and carries its state', () => {
    const { result } = render({ answerStates: new Map([['q1', UNKNOWN]]) })
    expect([...result.current.unconfirmedIds]).toEqual(['q1'])
    expect([...result.current.unknownIds]).toEqual(['q1'])
    expect([...result.current.refusedIds]).toEqual([])
    expect(result.current.unknownNumbers).toEqual([1])
    expect(result.current.refusedNumbers).toEqual([])
    expect(result.current.refusedFirstNumbers).toEqual([])
    expect(result.current.unconfirmedNumbers).toEqual([])
    expect(result.current.unconfirmedNotice).toEqual({ state: UNKNOWN })
  })

  it('shows no notice while a change of the question is open, and keeps the flag', () => {
    const { result } = render({ answerStates: new Map([['q1', UNKNOWN]]), changing: true })
    expect(result.current.unconfirmedNotice).toBeNull()
    expect(result.current.unknownNumbers).toEqual([1])
  })

  it('does not list the question as an unconfirmed pick when a pick is also open', () => {
    const { result } = render({ answerStates: new Map([['q1', UNKNOWN]]) })
    act(() => result.current.handleSelectionChange('c'))
    expect(result.current.unconfirmedNumbers).toEqual([])
    expect(result.current.unknownNumbers).toEqual([1])
  })

  it('reports nothing in study mode', () => {
    const { result } = render({ isExam: false, answerStates: new Map([['q1', UNKNOWN]]) })
    expect(result.current.unknownIds.size).toBe(0)
    expect(result.current.unknownNumbers).toEqual([])
  })
})
