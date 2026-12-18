import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftAnswer } from '../../types'
import type { AnswerState } from '../_utils/answer-state'
import { useUnconfirmedPicks } from './use-unconfirmed-picks'

type Props = Parameters<typeof useUnconfirmedPicks>[0]

const QUESTION_IDS = ['q1', 'q2', 'q3']

function answer(optionId: string): DraftAnswer {
  return { selectedOptionId: optionId, responseTimeMs: 1 }
}

function makeProps(over: Partial<Props> = {}): Props {
  return {
    questionId: 'q1',
    answers: new Map(),
    isExam: true,
    questionIds: QUESTION_IDS,
    currentIndex: 0,
    activeTab: undefined,
    changeCount: 0,
    changing: false,
    answerStates: new Map(),
    ...over,
  }
}

describe('useUnconfirmedPicks', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('exposes the pick of the current question as pending and flags it as unconfirmed', () => {
    const { result } = renderHook((p: Props) => useUnconfirmedPicks(p), {
      initialProps: makeProps(),
    })
    act(() => result.current.select('a'))
    expect(result.current.pendingOptionId).toBe('a')
    expect([...result.current.unconfirmedIds]).toEqual(['q1'])
    expect(result.current.unconfirmedNumbers).toEqual([1])
  })

  it('shows no notice for an unconfirmed pick until the student was warned', () => {
    const { result } = renderHook((p: Props) => useUnconfirmedPicks(p), {
      initialProps: makeProps(),
    })
    act(() => result.current.select('a'))
    expect(result.current.unconfirmedNotice).toBeNull()
    act(() => result.current.markWarned())
    expect(result.current.unconfirmedNotice).toBe('first')
  })

  it('reports a changed notice when the pick differs from a saved answer', () => {
    const answers = new Map([['q1', answer('a')]])
    const { result } = renderHook((p: Props) => useUnconfirmedPicks(p), {
      initialProps: makeProps({ answers }),
    })
    act(() => result.current.select('b'))
    act(() => result.current.markWarned())
    expect(result.current.unconfirmedNotice).toBe('changed')
  })

  it('keeps an exam pick when the question changes', () => {
    const { result, rerender } = renderHook((p: Props) => useUnconfirmedPicks(p), {
      initialProps: makeProps(),
    })
    act(() => result.current.select('a'))
    rerender(makeProps({ questionId: 'q2', currentIndex: 1 }))
    expect(result.current.pendingOptionId).toBeNull()
    expect([...result.current.unconfirmedIds]).toEqual(['q1'])
    rerender(makeProps({ questionId: 'q1', currentIndex: 0 }))
    expect(result.current.pendingOptionId).toBe('a')
  })

  it('clears a study pick when the question changes', () => {
    const { result, rerender } = renderHook((p: Props) => useUnconfirmedPicks(p), {
      initialProps: makeProps({ isExam: false }),
    })
    act(() => result.current.select('a'))
    expect(result.current.pendingOptionId).toBe('a')
    rerender(makeProps({ isExam: false, questionId: 'q2', currentIndex: 1 }))
    rerender(makeProps({ isExam: false, questionId: 'q1', currentIndex: 0 }))
    expect(result.current.pendingOptionId).toBeNull()
  })

  it('flags nothing outside an exam', () => {
    const { result } = renderHook((p: Props) => useUnconfirmedPicks(p), {
      initialProps: makeProps({ isExam: false }),
    })
    act(() => result.current.select('a'))
    act(() => result.current.markWarned())
    expect(result.current.unconfirmedIds.size).toBe(0)
    expect(result.current.unconfirmedNotice).toBeNull()
  })

  it('drops the pick of the question when the change count moves in an exam', () => {
    const { result, rerender } = renderHook((p: Props) => useUnconfirmedPicks(p), {
      initialProps: makeProps({ answers: new Map([['q1', answer('a')]]) }),
    })
    act(() => result.current.select('b'))
    rerender(makeProps({ answers: new Map([['q1', answer('b')]]), changeCount: 1 }))
    expect(result.current.pendingOptionId).toBeNull()
    expect(result.current.unconfirmedIds.size).toBe(0)
  })

  it('shows the state at once, without a warning, and lists the question once as that state', () => {
    const answerStates = new Map<string, AnswerState>([
      ['q1', { kind: 'refused', newId: 'b', oldId: 'a' }],
      ['q2', { kind: 'refused', newId: 'c' }],
      ['q3', { kind: 'unknown', uncertain: [{ id: 'd' }] }],
    ])
    const { result } = renderHook((p: Props) => useUnconfirmedPicks(p), {
      initialProps: makeProps({ answerStates, answers: new Map([['q1', answer('a')]]) }),
    })
    act(() => result.current.select('b'))
    expect(result.current.unconfirmedNotice).toEqual({ state: answerStates.get('q1') })
    expect(result.current.refusedNumbers).toEqual([1])
    expect(result.current.refusedFirstNumbers).toEqual([2])
    expect(result.current.unknownNumbers).toEqual([3])
    expect(result.current.unconfirmedNumbers).toEqual([])
    expect([...result.current.unconfirmedIds].sort()).toEqual(['q1', 'q2', 'q3'])
    expect([...result.current.unknownIds]).toEqual(['q3'])
  })

  it('hides the notice while the change of the question is open', () => {
    const answerStates = new Map<string, AnswerState>([['q1', { kind: 'continued', newId: 'b' }]])
    const { result } = renderHook((p: Props) => useUnconfirmedPicks(p), {
      initialProps: makeProps({ answerStates, changing: true }),
    })
    expect(result.current.unconfirmedNotice).toBeNull()
  })

  it('ignores answer states outside an exam', () => {
    const answerStates = new Map<string, AnswerState>([['q1', { kind: 'refused', newId: 'b' }]])
    const { result } = renderHook((p: Props) => useUnconfirmedPicks(p), {
      initialProps: makeProps({ isExam: false, answerStates }),
    })
    expect(result.current.refusedIds.size).toBe(0)
    expect(result.current.refusedFirstNumbers).toEqual([])
  })
})
