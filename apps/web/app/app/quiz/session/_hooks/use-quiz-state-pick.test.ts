import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INVALID_INPUT } from '../../actions/progress-error-messages'

const { mockSaveAnswer } = vi.hoisted(() => ({ mockSaveAnswer: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('./quiz-submit', () => ({
  handleSubmitSession: vi.fn(),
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
vi.mock('../../actions/check-answer', () => ({ checkAnswer: vi.fn() }))

import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetUnsavedAnswers } from '../_utils/unsaved-answers'
import { useQuizState } from './use-quiz-state'
import { useQuizUI } from './use-quiz-ui'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'

const QUESTION = {
  id: Q1,
  question_text: 'q',
  question_image_url: null,
  question_number: null,
  explanation_text: null,
  explanation_image_url: null,
  options: [
    { id: 'a', text: 'Alpha' },
    { id: 'b', text: 'Beta' },
  ],
  question_type: 'multiple_choice' as const,
  dialog_template: null,
  blanks_safe: null,
  ordering_items: null,
  diagram_config: null,
}

/** The state and the screen hook on top of it, as the runner wires them. */
function setup() {
  return renderHook(() => {
    const s = useQuizState({
      userId: 'u',
      sessionId: SESSION,
      questions: [QUESTION],
      mode: 'exam',
      initialAnswers: { [Q1]: { selectedOptionId: 'a', responseTimeMs: 1 } },
    })
    const ui = useQuizUI({
      feedback: s.feedback,
      currentIndex: s.currentIndex,
      changeCount: s.changeCount,
      changing: s.changing,
      questionId: s.questionId,
      answers: s.answers,
      isExam: true,
      questionIds: s.questionIds,
      answerStates: s.answerStates,
    })
    return { s, ui }
  }).result
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  _resetUnsavedAnswers()
  _resetRefusedSave()
  mockSaveAnswer.mockResolvedValue({ success: true })
})

describe('exam — a recorded change ends its pick', () => {
  it('A3: clears the pick when the change is confirmed, so a rolled-back change never shows an unconfirmed pick', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: INVALID_INPUT })
    const r = setup()
    act(() => r.current.s.startChange())
    act(() => r.current.ui.handleSelectionChange('b'))
    expect(r.current.ui.pendingOptionId).toBe('b')
    await act(async () => {
      await r.current.s.handleSelectAnswer('b')
    })
    expect(r.current.ui.pendingOptionId).toBeNull()
    await waitFor(() => expect(r.current.s.answerStates.get(Q1)?.kind).toBe('refused'))
    expect(r.current.s.existingAnswer?.selectedOptionId).toBe('a')
    expect(r.current.ui.unconfirmedNumbers).toEqual([])
  })

  it('T6: names the answer being sent while the save is in flight, and keeps Change Answer off', async () => {
    let finish: (v: unknown) => void = () => undefined
    mockSaveAnswer.mockReturnValue(new Promise((res) => (finish = res)))
    const r = setup()
    act(() => r.current.s.startChange())
    await act(async () => {
      await r.current.s.handleSelectAnswer('b')
    })
    expect(r.current.s.savingText).toBe('Sending answer B…')
    expect(r.current.s.canChange).toBe(false)
    await act(async () => finish({ success: true }))
    await waitFor(() => expect(r.current.s.savingText).toBeNull())
    expect(r.current.s.answerSaved).toBe(true)
  })

  it('T2: a change refused with no message names both answers and the answer that counts, as saved', async () => {
    mockSaveAnswer.mockResolvedValue({ success: false, error: INVALID_INPUT })
    const r = setup()
    act(() => r.current.s.startChange())
    await act(async () => {
      await r.current.s.handleSelectAnswer('b')
    })
    await waitFor(() => expect(r.current.s.canChange).toBe(true))
    expect(r.current.ui.unconfirmedNotice).toEqual({
      state: { kind: 'refused', newId: 'b', oldId: 'a', reason: undefined },
    })
    expect(r.current.s.answerSaved).toBe(true)
    expect([...r.current.ui.refusedIds]).toEqual([Q1])
    expect(r.current.ui.refusedNumbers).toEqual([1])
  })
})
