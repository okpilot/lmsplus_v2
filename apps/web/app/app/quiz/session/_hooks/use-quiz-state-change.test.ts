import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVALID_INPUT } from '../../actions/progress-error-messages'

const { mockSaveAnswer, mockHandleSubmitSession, mockCheckAnswer } = vi.hoisted(() => ({
  mockCheckAnswer: vi.fn(),
  mockSaveAnswer: vi.fn(),
  mockHandleSubmitSession: vi.fn(),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('./quiz-submit', () => ({
  handleSubmitSession: (...a: unknown[]) => mockHandleSubmitSession(...a),
  handleSaveSession: vi.fn(),
  handleDiscardSession: vi.fn(),
}))
vi.mock('./use-pinned-questions', () => ({
  usePinnedQuestions: () => ({
    pinnedQuestions: new Set<string>(),
    pinnedRef: { current: new Set<string>() },
    togglePin: vi.fn(() => new Set<string>()),
  }),
}))
vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: (...a: unknown[]) => mockSaveAnswer(...a),
  saveQuizPosition: () => Promise.resolve({ success: true }),
}))
vi.mock('../../actions/check-answer', () => ({
  checkAnswer: (...a: unknown[]) => mockCheckAnswer(...a),
}))

import { _resetRefusedSave, skipRefusedSave } from '../_utils/refused-save'
import { _resetUnsavedAnswers } from '../_utils/unsaved-answers'
import { useQuizState } from './use-quiz-state'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const Q2 = '00000000-0000-4000-a000-000000000022'

const question = (id: string) => ({
  id,
  question_text: id,
  question_image_url: null,
  question_number: null,
  explanation_text: null,
  explanation_image_url: null,
  options: [],
  question_type: 'multiple_choice' as const,
  dialog_template: null,
  blanks_safe: null,
  ordering_items: null,
  diagram_config: null,
})

function setup() {
  return renderHook(() =>
    useQuizState({
      userId: 'u',
      sessionId: SESSION,
      questions: [question(Q1), question(Q2)],
      mode: 'exam',
      initialAnswers: { [Q1]: { selectedOptionId: 'a', responseTimeMs: 1 } },
    }),
  ).result
}

beforeEach(() => {
  vi.resetAllMocks()
  _resetUnsavedAnswers()
  _resetRefusedSave()
  mockSaveAnswer.mockResolvedValue({ success: true })
  mockCheckAnswer.mockResolvedValue({
    success: true,
    isCorrect: true,
    correctOptionId: 'a',
    explanationText: null,
    explanationImageUrl: null,
  })
  mockHandleSubmitSession.mockResolvedValue(undefined)
})

describe('exam — change a confirmed answer', () => {
  it('sends the new answer for the changed question and keeps the answered count', async () => {
    const r = setup()
    expect(r.current.canChange).toBe(true)
    act(() => r.current.startChange())
    expect(r.current.changing).toBe(true)
    expect(r.current.existingAnswer?.selectedOptionId).toBe('a')
    await act(async () => {
      await r.current.handleSelectAnswer('b')
    })
    await waitFor(() => expect(r.current.answerSaved).toBe(true))
    expect(mockSaveAnswer).toHaveBeenCalledOnce()
    expect(mockSaveAnswer.mock.calls[0]?.[0]).toMatchObject({
      sessionId: SESSION,
      questionId: Q1,
      answer: { selectedOptionId: 'b' },
    })
    expect(r.current.answeredCount).toBe(1)
    expect([...r.current.answeredIds]).toEqual([Q1])
    expect(r.current.existingAnswer?.selectedOptionId).toBe('b')
    expect(r.current.changing).toBe(false)
  })

  it('disables Change Answer until the save settles', async () => {
    let finish: (v: unknown) => void = () => undefined
    mockSaveAnswer.mockReturnValue(new Promise((r) => (finish = r)))
    const r = setup()
    act(() => r.current.startChange())
    await act(async () => {
      await r.current.handleSelectAnswer('b')
    })
    expect(r.current.canChange).toBe(false)
    expect(r.current.answerSaved).toBe(false)
    await act(async () => finish({ success: true }))
    await waitFor(() => expect(r.current.canChange).toBe(true))
    expect(r.current.answerSaved).toBe(true)
  })

  it('A8: shows the old answer again, as saved, when the server refuses the new one', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: INVALID_INPUT })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const r = setup()
    act(() => r.current.startChange())
    await act(async () => {
      await r.current.handleSelectAnswer('b')
    })
    await waitFor(() => expect(r.current.canChange).toBe(true))
    expect(r.current.existingAnswer?.selectedOptionId).toBe('a')
    expect(r.current.answerSaved).toBe(true)
    expect(r.current.answerStates.get(Q1)).toMatchObject({
      kind: 'refused',
      newId: 'b',
      oldId: 'a',
    })
  })

  it('keeps the old answer and sends nothing when the change is kept', async () => {
    const r = setup()
    act(() => r.current.startChange())
    act(() => r.current.keepSaved())
    expect(r.current.changing).toBe(false)
    expect(await r.current.handleSelectAnswer('b')).toBe(false)
    expect(r.current.existingAnswer?.selectedOptionId).toBe('a')
    expect(mockSaveAnswer).not.toHaveBeenCalled()
  })

  it('closes the change on navigation: the old answer stays and a pick records nothing', async () => {
    const r = setup()
    act(() => r.current.startChange())
    act(() => r.current.navigateTo(1))
    act(() => r.current.navigateTo(0))
    expect(r.current.changing).toBe(false)
    expect(await r.current.handleSelectAnswer('b')).toBe(false)
    expect(r.current.existingAnswer?.selectedOptionId).toBe('a')
    expect(mockSaveAnswer).not.toHaveBeenCalled()
  })

  it('finishes with the old answer and no answer save while a change is open', async () => {
    const r = setup()
    act(() => r.current.startChange())
    act(() => r.current.setShowFinishDialog(true))
    await act(async () => {
      await r.current.handleSubmit()
    })
    expect(mockHandleSubmitSession).toHaveBeenCalledOnce()
    const { answers } = (mockHandleSubmitSession.mock.calls[0] ?? [])[0] as {
      answers: Map<string, { selectedOptionId: string }>
    }
    expect(answers.get(Q1)?.selectedOptionId).toBe('a')
    expect(mockSaveAnswer).not.toHaveBeenCalled()
  })
})

describe('practice — no change', () => {
  it('offers no Change Answer for a confirmed answer', async () => {
    const r = renderHook(() =>
      useQuizState({ userId: 'u', sessionId: SESSION, questions: [question(Q1)] }),
    ).result
    await act(async () => {
      await r.current.handleSelectAnswer('a')
    })
    expect(r.current.canChange).toBe(false)
    expect(r.current.changing).toBe(false)
  })
})

describe('exam — a first answer the student continued without', () => {
  it('is removed again and Finish does not wait on it', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      mockSaveAnswer.mockResolvedValue({ success: false, error: 'Could not save progress' })
      const r = setup()
      act(() => r.current.navigateTo(1))
      await act(async () => {
        await r.current.handleSelectAnswer('c')
        await vi.advanceTimersByTimeAsync(6000)
      })
      expect(r.current.existingAnswer?.selectedOptionId).toBe('c')
      await act(async () => {
        skipRefusedSave()
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(r.current.existingAnswer).toBeUndefined()
      const calls = mockSaveAnswer.mock.calls.length
      await act(async () => {
        const finish = r.current.handleSubmit()
        await vi.advanceTimersByTimeAsync(10)
        await finish
      })
      expect(mockSaveAnswer.mock.calls.length).toBe(calls)
      expect(mockHandleSubmitSession).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})
