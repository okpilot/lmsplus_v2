// Finish and the error messages of the quiz state, with the real submit path.
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockReplace, mockFinish, mockCheck, mockSave, mockClassify } = vi.hoisted(() => ({
  mockReplace: vi.fn(),
  mockFinish: vi.fn(),
  mockCheck: vi.fn(),
  mockSave: vi.fn(),
  mockClassify: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('../../actions/finish', () => ({
  finishQuizSession: (...a: unknown[]) => mockFinish(...a),
}))
vi.mock('../../actions/discard', () => ({ discardQuiz: vi.fn() }))
vi.mock('../../actions/check-answer', () => ({
  checkAnswer: (...a: unknown[]) => mockCheck(...a),
}))
vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: (...a: unknown[]) => mockSave(...a),
  saveQuizPosition: () => Promise.resolve({ success: true }),
  claimQuizSession: () => Promise.resolve({ success: true }),
}))
vi.mock('../_utils/classify-failure', () => ({
  classifyFailure: (...a: unknown[]) => mockClassify(...a),
  linkIsDown: () => false,
}))
vi.mock('./use-pinned-questions', () => ({
  usePinnedQuestions: () => ({
    pinnedQuestions: new Set<string>(),
    pinnedRef: { current: new Set<string>() },
    togglePin: vi.fn(() => new Set<string>()),
  }),
}))

import { PROGRESS_ERROR_MESSAGES, SIGN_IN } from '../../actions/progress-error-messages'
import { _resetConnectionState } from '../_utils/connection-state'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import { _resetUnsavedAnswers } from '../_utils/unsaved-answers'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { useQuizState } from './use-quiz-state'

const SESSION_ID = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const Q2 = '00000000-0000-4000-a000-000000000022'
const BAD_ANSWER = PROGRESS_ERROR_MESSAGES.invalid_answer
const ENDED = 'This session has already ended.'

function question(id: string) {
  return {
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
  }
}

const QUESTIONS = [question(Q1), question(Q2)]

function mount(over: Partial<Parameters<typeof useQuizState>[0]> = {}) {
  return renderHook(() =>
    useQuizState({
      userId: 'user-1',
      sessionId: SESSION_ID,
      questions: QUESTIONS,
      mode: 'study',
      ...over,
    }),
  )
}

const settle = () => act(async () => new Promise<void>((r) => setTimeout(r, 0)))

beforeEach(() => {
  vi.resetAllMocks()
  sessionStorage.clear()
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
  _resetUnsavedAnswers()
  _resetRunnerExit()
  mockFinish.mockResolvedValue({ success: true })
  mockSave.mockResolvedValue({ success: true })
  mockClassify.mockResolvedValue('server')
})

describe('moving to another question', () => {
  it('clears the message of a failed check', async () => {
    mockCheck.mockResolvedValue({ success: false, error: ENDED })
    const { result } = mount()
    await act(async () => {
      await result.current.handleSelectAnswer('opt-a')
    })
    expect(result.current.error).toBe(ENDED)
    act(() => result.current.navigate(1))
    expect(result.current.error).toBeNull()
  })

  it.each([
    ['practice', { mode: 'study' }],
    ['an exam', { mode: 'exam', examMode: 'mock_exam' }],
  ] as const)('keeps the message of a failed Finish in %s', async (_l, opts) => {
    mockFinish.mockResolvedValue({ success: false, error: 'Finish failed.' })
    const { result } = mount({
      ...opts,
      initialAnswers: { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 5 } },
    })
    await act(async () => {
      await result.current.handleSubmit()
    })
    expect(result.current.error).toBe('Finish failed.')
    act(() => result.current.navigateTo(1))
    expect(result.current.currentIndex).toBe(1)
    expect(result.current.error).toBe('Finish failed.')
  })

  it.each([
    ['first', 0, -1],
    ['last', 1, 1],
  ])('keeps the message of a failed check at the %s question', async (_l, initialIndex, delta) => {
    mockCheck.mockResolvedValue({ success: false, error: ENDED })
    const { result } = mount({ initialIndex })
    await act(async () => {
      await result.current.handleSelectAnswer('opt-a')
    })
    act(() => result.current.navigate(delta))
    expect(result.current.currentIndex).toBe(initialIndex)
    expect(result.current.error).toBe(ENDED)
  })

  it('keeps the message of a failed background save', async () => {
    mockSave.mockResolvedValue({ success: false, error: BAD_ANSWER })
    const { result } = mount({ mode: 'exam', examMode: 'mock_exam' })
    await act(async () => {
      await result.current.handleSelectAnswer('opt-a')
    })
    await settle()
    expect(result.current.error).toBe(BAD_ANSWER)
    act(() => result.current.navigateTo(1))
    expect(result.current.error).toBe(BAD_ANSWER)
  })
})

describe('the message of a failed Finish', () => {
  const ANSWERED = { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 5 } }

  async function failFinish(over: Parameters<typeof mount>[0]) {
    mockFinish.mockResolvedValue({ success: false, error: 'Finish failed.' })
    const { result } = mount({ ...over, initialAnswers: ANSWERED, initialIndex: 1 })
    await act(async () => {
      await result.current.handleSubmit()
    })
    expect(result.current.error).toBe('Finish failed.')
    return result
  }

  it.each([
    ['a failed check', { mode: 'study' }, ENDED],
    ['a refused save', { mode: 'exam', examMode: 'mock_exam' }, BAD_ANSWER],
  ] as const)('gives way to %s and comes back after it', async (_l, opts, newer) => {
    const result = await failFinish(opts)
    mockCheck.mockResolvedValue({ success: false, error: newer })
    mockSave.mockResolvedValue({ success: false, error: newer })
    await act(async () => {
      await result.current.handleSelectAnswer('opt-a')
    })
    await settle()
    expect(result.current.error).toBe(newer)
    expect(result.current.submitError).toBe('Finish failed.')

    act(() => result.current.navigateTo(0))
    await settle()
    expect(result.current.error).toBe('Finish failed.')
  })

  it('is replaced by the message of the next Finish', async () => {
    const result = await failFinish({ mode: 'study' })
    mockFinish.mockResolvedValue({ success: false, error: 'Second failure.' })
    await act(async () => {
      await result.current.handleSubmit()
    })
    expect(result.current.error).toBe('Second failure.')
    expect(result.current.submitError).toBe('Second failure.')
  })
})

describe('Finish', () => {
  it('removes an answer that the server refuses at the resend', async () => {
    mockClassify.mockResolvedValue('signed-out')
    mockSave.mockResolvedValueOnce({ success: false, error: SIGN_IN })
    const { result } = mount({ mode: 'exam', examMode: 'mock_exam' })
    await act(async () => {
      await result.current.handleSelectAnswer('opt-a')
    })
    await settle()
    expect(result.current.answeredCount).toBe(1)

    _resetConnectionState()
    mockClassify.mockResolvedValue('server')
    mockSave.mockResolvedValue({ success: false, error: BAD_ANSWER })
    await act(async () => {
      await result.current.handleSubmit()
    })
    expect(mockSave).toHaveBeenCalledTimes(2)
    expect(result.current.answeredCount).toBe(0)
    expect(result.current.error).toBe(BAD_ANSWER)
    expect(mockFinish).not.toHaveBeenCalled()
  })

  it.each([
    ['mock_exam', `/app/quiz/report?session=${SESSION_ID}`],
    ['internal_exam', `/app/internal-exam/report?session=${SESSION_ID}`],
    ['vfr_rt_exam', `/app/vfr-rt/report?session=${SESSION_ID}`],
  ] as const)('of an empty %s opens the report of that exam', async (examMode, report) => {
    const { result } = mount({ mode: 'exam', examMode })
    await act(async () => {
      await result.current.handleSubmit()
    })
    expect(mockFinish).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledWith(report)
  })

  it('of a practice quiz with no answers shows a message and sends nothing', async () => {
    const { result } = mount()
    await act(async () => {
      await result.current.handleSubmit()
    })
    expect(result.current.error).toBe('No answers to submit.')
    expect(mockFinish).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
  })
})

describe('the saved mark', () => {
  it('stays off in practice for a saved answer', () => {
    const { result } = mount({
      initialAnswers: { [Q1]: { selectedOptionId: 'opt-a', responseTimeMs: 5 } },
    })
    expect(result.current.existingAnswer?.selectedOptionId).toBe('opt-a')
    expect(result.current.answerSaved).toBe(false)
  })
})
