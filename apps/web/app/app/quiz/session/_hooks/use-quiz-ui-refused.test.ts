import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AnswerFeedback } from '../../types'
import { useQuizUI } from './use-quiz-ui'

const REASON = 'This session has already ended.'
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
    refused: new Map([['q1', REASON]]),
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
    expect(result.current.unconfirmedNotice).toEqual({ refused: REASON, hasSaved: true })
  })

  it('says no answer is saved when the refused answer was the first', () => {
    const { result } = render({ answers: new Map() })
    expect(result.current.unconfirmedNotice).toEqual({ refused: REASON, hasSaved: false })
  })

  it('wins over the changed notice of a pick on the same question', () => {
    const { result } = render()
    act(() => result.current.handleSelectionChange('b'))
    act(() => result.current.markWarned())
    expect(result.current.unconfirmedNotice).toEqual({ refused: REASON, hasSaved: true })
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
    rerender(baseProps({ refused: new Map() }))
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
      refused: new Map([
        ['q1', REASON],
        ['q3', REASON],
      ]),
    })
    expect(result.current.refusedNumbers).toEqual([1])
    expect(result.current.refusedFirstNumbers).toEqual([3])
  })
})
