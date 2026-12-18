import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useExamAnswerBuffer } from './use-exam-answer-buffer'

// ---- Fixtures -------------------------------------------------------------

const Q1 = '00000000-0000-4000-a000-000000000011'
const Q2 = '00000000-0000-4000-a000-000000000022'

function makeOpts(questionId = Q1, startTime = Date.now()) {
  return {
    sessionId: 'S1',
    getQuestionId: vi.fn(() => questionId),
    getAnswerStartTime: vi.fn(() => startTime),
  }
}

// ---- Lifecycle ------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

// ---- Initial state --------------------------------------------------------

describe('useExamAnswerBuffer — initial state', () => {
  it('starts with an empty answers map', () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts()))
    expect(result.current.answers.size).toBe(0)
  })

  it('exposes answersRef that mirrors the answers map', () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts()))
    expect(result.current.answersRef.current.size).toBe(0)
  })
})

// ---- recordAnswer — selected option happy path ---------------------------

describe('useExamAnswerBuffer — recordAnswer (selected option)', () => {
  it('returns true and records the answer on first confirmation', async () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts(Q1)))
    let returned: boolean | undefined
    await act(async () => {
      returned = await result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })
    expect(returned).toBe(true)
    expect(result.current.answers.size).toBe(1)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('stores the elapsed response time in milliseconds', async () => {
    const start = Date.now() - 2000
    const opts = makeOpts(Q1, start)
    const { result } = renderHook(() => useExamAnswerBuffer(opts))
    await act(async () => {
      await result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })
    const recorded = result.current.answers.get(Q1)
    expect(recorded?.responseTimeMs).toBeGreaterThanOrEqual(2000)
  })

  it('records answers for different questions independently', async () => {
    let currentQuestion = Q1
    let currentStart = Date.now() - 1000

    const opts = {
      sessionId: 'S1',
      getQuestionId: () => currentQuestion,
      getAnswerStartTime: () => currentStart,
    }

    const { result } = renderHook(() => useExamAnswerBuffer(opts))

    await act(async () => {
      await result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })

    // Switch to Q2
    currentQuestion = Q2
    currentStart = Date.now() - 500

    await act(async () => {
      await result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })

    expect(result.current.answers.size).toBe(2)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
    expect(result.current.answers.get(Q2)?.selectedOptionId).toBe('opt-b')
  })
})

// ---- Lock semantics -------------------------------------------------------

describe('useExamAnswerBuffer — lock semantics', () => {
  it('returns false and does not overwrite when a question is already answered', async () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts(Q1)))

    await act(async () => {
      await result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })

    let secondReturn: boolean | undefined
    await act(async () => {
      secondReturn = await result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })

    expect(secondReturn).toBe(false)
    // Original answer must be preserved
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
    expect(result.current.answers.size).toBe(1)
  })

  it('answersRef reflects the locked state immediately after confirmation', async () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts(Q1)))

    await act(async () => {
      await result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })

    // answersRef must have been updated synchronously (before React re-render)
    expect(result.current.answersRef.current.has(Q1)).toBe(true)
    expect(result.current.answersRef.current.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('blocks a second confirmation for the same question even in the same tick', async () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts(Q1)))

    let firstReturn: boolean | undefined
    let secondReturn: boolean | undefined

    await act(async () => {
      // Fire both without awaiting between them
      const p1 = result.current.recordAnswer({ selectedOptionId: 'opt-a' })
      const p2 = result.current.recordAnswer({ selectedOptionId: 'opt-b' })
      ;[firstReturn, secondReturn] = await Promise.all([p1, p2])
    })

    expect(firstReturn).toBe(true)
    expect(secondReturn).toBe(false)
    expect(result.current.answers.size).toBe(1)
  })
})

// ---- initialAnswers hydration -----------------------------------------------

describe('useExamAnswerBuffer — initialAnswers hydration', () => {
  it('hydrates from initialAnswers on mount', () => {
    const opts = {
      ...makeOpts(Q1),
      initialAnswers: { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 500 } },
    }
    const { result } = renderHook(() => useExamAnswerBuffer(opts))
    expect(result.current.answers.size).toBe(1)
    expect(result.current.answers.get(Q1)).toEqual({
      selectedOptionId: 'opt-a',
      responseTimeMs: 500,
    })
  })

  it('does not overwrite a hydrated (locked) answer', async () => {
    const opts = {
      ...makeOpts(Q1),
      initialAnswers: { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 500 } },
    }
    const { result } = renderHook(() => useExamAnswerBuffer(opts))
    let returned: boolean | undefined
    await act(async () => {
      returned = result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(returned).toBe(false)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-a')
    expect(result.current.answers.size).toBe(1)
  })

  it('still records a fresh answer for a question not in initialAnswers', async () => {
    const currentQuestion = Q2
    const opts = {
      sessionId: 'S1',
      getQuestionId: () => currentQuestion,
      getAnswerStartTime: vi.fn(() => Date.now() - 100),
      initialAnswers: { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 500 } },
    }
    const { result } = renderHook(() => useExamAnswerBuffer(opts))
    let returned: boolean | undefined
    await act(async () => {
      returned = result.current.recordAnswer({ selectedOptionId: 'opt-c' })
    })
    expect(returned).toBe(true)
    expect(result.current.answers.size).toBe(2)
    expect(result.current.answers.get(Q2)?.selectedOptionId).toBe('opt-c')
  })
})

// ---- answersRef sync -------------------------------------------------------

describe('useExamAnswerBuffer — answersRef stays in sync with answers state', () => {
  it('answersRef and answers map contain the same entries after recording', async () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts(Q1)))

    await act(async () => {
      await result.current.recordAnswer({ selectedOptionId: 'opt-c' })
    })

    // Both references must agree
    expect(result.current.answersRef.current.size).toBe(result.current.answers.size)
    expect(result.current.answersRef.current.get(Q1)).toEqual(result.current.answers.get(Q1))
  })
})

// ---- recordAnswer — non-MC drafts ------------------------------------------

describe('useExamAnswerBuffer — recordAnswer', () => {
  it.each([
    [{ responseText: 'cleared' }],
    [{ blankAnswers: [{ index: 0, text: 'cleared' }] }],
    [{ order: ['a', 'b'] }],
    [{ mapping: [{ zoneId: 'z1', labelId: 'l1' }] }],
  ])('records a non-MC draft with an elapsed response time', async (draft) => {
    const opts = makeOpts(Q1, Date.now() - 1500)
    const { result } = renderHook(() => useExamAnswerBuffer(opts))
    let returned: boolean | undefined
    await act(async () => {
      returned = result.current.recordAnswer(draft)
    })
    expect(returned).toBe(true)
    expect(result.current.answers.get(Q1)).toMatchObject(draft)
    expect(result.current.answers.get(Q1)?.responseTimeMs).toBeGreaterThanOrEqual(1500)
  })

  it('keeps the first answer when a second is recorded for the same question', async () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts(Q1)))
    let second: boolean | undefined
    await act(async () => {
      result.current.recordAnswer({ responseText: 'first' })
      second = result.current.recordAnswer({ responseText: 'second' })
    })
    expect(second).toBe(false)
    expect(result.current.answers.get(Q1)?.responseText).toBe('first')
  })

  it('rejects a non-MC draft when an MC answer already locked the question', async () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts(Q1)))
    let returned: boolean | undefined
    await act(async () => {
      result.current.recordAnswer({ selectedOptionId: 'opt-a' })
      returned = result.current.recordAnswer({ order: ['a'] })
    })
    expect(returned).toBe(false)
    expect(result.current.answers.get(Q1)?.order).toBeUndefined()
  })
})

// ---- a refusal without a stored answer ---------------------------------------

const sent = (id: string, seq: number) =>
  ({ type: 'sent', draft: { selectedOptionId: id }, seq, pin: false }) as const
const REFUSAL = { reason: 'That question is not part of this session.', sameResult: true }

describe('useExamAnswerBuffer — a refusal without a stored answer', () => {
  it('removes the answer and lets the question be answered again', () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts(Q1)))
    act(() => {
      result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })
    act(() => {
      result.current.dispatch(Q1, sent('opt-a', 1))
      result.current.dispatch(Q1, { type: 'rejected', seq: 1, refusal: REFUSAL })
    })
    expect(result.current.answers.has(Q1)).toBe(false)
    expect(result.current.answersRef.current.has(Q1)).toBe(false)
    let returned: boolean | undefined
    act(() => {
      returned = result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(returned).toBe(true)
    expect(result.current.answers.get(Q1)?.selectedOptionId).toBe('opt-b')
  })
})

describe('useExamAnswerBuffer — saved ids', () => {
  const loaded = { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 5 } }

  it('treats answers loaded from the server as saved and unanswered questions as not', () => {
    const { result } = renderHook(() =>
      useExamAnswerBuffer({ ...makeOpts(), initialAnswers: loaded }),
    )
    expect(result.current.savedIds.has(Q1)).toBe(true)
    expect(result.current.savedIds.has(Q2)).toBe(false)
  })

  it('does not treat a freshly recorded answer as saved until its save ends saved', async () => {
    const { result } = renderHook(() => useExamAnswerBuffer(makeOpts(Q1)))
    await act(async () => {
      await result.current.recordAnswer({ selectedOptionId: 'opt-a' })
    })
    expect(result.current.answers.has(Q1)).toBe(true)
    expect(result.current.savedIds.has(Q1)).toBe(false)
    act(() => {
      result.current.dispatch(Q1, sent('opt-a', 1))
      result.current.dispatch(Q1, { type: 'saved', seq: 1 })
    })
    expect(result.current.savedIds.has(Q1)).toBe(true)
  })

  it('clears the saved mark while a change is unsaved and sets none for a new answer on a question with no stored answer', async () => {
    const { result } = renderHook(() =>
      useExamAnswerBuffer({ ...makeOpts(Q2), initialAnswers: loaded }),
    )
    expect(result.current.savedIds.has(Q1)).toBe(true)
    act(() => {
      result.current.startChange()
    })
    act(() => {
      result.current.dispatch(Q1, {
        type: 'record',
        answer: { selectedOptionId: 'opt-b', responseTimeMs: 1 },
      })
    })
    expect(result.current.savedIds.has(Q1)).toBe(false)
    await act(async () => {
      await result.current.recordAnswer({ selectedOptionId: 'opt-b' })
    })
    expect(result.current.answers.get(Q2)?.selectedOptionId).toBe('opt-b')
    expect(result.current.savedIds.has(Q2)).toBe(false)
  })
})
