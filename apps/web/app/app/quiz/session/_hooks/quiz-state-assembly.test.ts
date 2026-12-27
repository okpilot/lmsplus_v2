import { describe, expect, it, vi } from 'vitest'
import type { SessionQuestion } from '@/app/app/_types/session'
import { type AssembleQuizStateInput, assembleQuizState } from './quiz-state-assembly'
import type { RecordedAnswer } from './use-answer-engine'

const QUESTION = { id: 'q1' } as unknown as SessionQuestion

function makePipeline(overrides: Partial<AssembleQuizStateInput['p']> = {}) {
  return {
    feedback: new Map(),
    answers: new Map(),
    refusals: new Map(),
    answering: false,
    handleSelectAnswer: vi.fn(),
    handleTextAnswer: vi.fn(),
    handleDialogFillAnswer: vi.fn(),
    handleOrderingAnswer: vi.fn(),
    handleDiagramLabelAnswer: vi.fn(),
    navigateTo: vi.fn(),
    navigate: vi.fn(),
    submitted: { current: false },
    error: null,
    submitting: false,
    pendingAction: null,
    handleSubmit: vi.fn(),
    handleSave: vi.fn(),
    handleDiscard: vi.fn(),
    showFinishDialog: false,
    setShowFinishDialog: vi.fn(),
    ...overrides,
  } as unknown as AssembleQuizStateInput['p']
}

function makeInput(overrides: Partial<AssembleQuizStateInput> = {}): AssembleQuizStateInput {
  return {
    nav: { currentIndex: 0, seenIndices: new Set([0]) },
    question: QUESTION,
    questionId: 'q1',
    questionIds: ['q1', 'q2'],
    pinnedQuestions: new Set<string>(),
    togglePin: vi.fn(),
    p: makePipeline(),
    isExam: false,
    isDiscovery: false,
    ...overrides,
  }
}

describe('assembleQuizState', () => {
  it('shows a background save error in the session panel but not as a submit error', () => {
    const state = assembleQuizState(makeInput({ saveError: 'Your progress could not be saved.' }))
    expect(state.error).toBe('Your progress could not be saved.')
    expect(state.submitError).toBeNull()
  })

  it('reports a submit failure as both the panel error and the submit error', () => {
    const state = assembleQuizState(
      makeInput({ p: makePipeline({ error: 'Failed to submit.' }), saveError: 'Not saved.' }),
    )
    expect(state.error).toBe('Failed to submit.')
    expect(state.submitError).toBe('Failed to submit.')
  })

  it('carries currentIndex and seenIndices through from nav', () => {
    const state = assembleQuizState(
      makeInput({ nav: { currentIndex: 2, seenIndices: new Set([0, 1, 2]) } }),
    )
    expect(state.currentIndex).toBe(2)
    expect(state.seenIndices).toEqual(new Set([0, 1, 2]))
  })

  it('derives answeredCount from the answers map size', () => {
    const answers = new Map<string, RecordedAnswer>([
      ['q1', { selectedOptionId: 'a', responseTimeMs: 1, state: 'saved' }],
      ['q2', { selectedOptionId: 'b', responseTimeMs: 2, state: 'saved' }],
    ])
    const state = assembleQuizState(makeInput({ p: makePipeline({ answers }) }))
    expect(state.answeredCount).toBe(2)
  })

  it('returns existingAnswer for the current question id', () => {
    const answer: RecordedAnswer = { selectedOptionId: 'a', responseTimeMs: 1, state: 'saved' }
    const answers = new Map<string, RecordedAnswer>([['q1', answer]])
    const state = assembleQuizState(makeInput({ p: makePipeline({ answers }), questionId: 'q1' }))
    expect(state.existingAnswer).toBe(answer)
  })

  it('returns undefined existingAnswer when the question has not been answered', () => {
    const state = assembleQuizState(makeInput({ questionId: 'q1' }))
    expect(state.existingAnswer).toBeUndefined()
  })

  it('returns currentFeedback from the feedback map, or null when absent', () => {
    const feedback = new Map([['q1', { isCorrect: true }]]) as never
    const state = assembleQuizState(makeInput({ questionId: 'q1', p: makePipeline({ feedback }) }))
    expect(state.currentFeedback).toEqual({ isCorrect: true })

    const noFeedbackState = assembleQuizState(
      makeInput({ questionId: 'q9', p: makePipeline({ feedback }) }),
    )
    expect(noFeedbackState.currentFeedback).toBeNull()
  })

  it('passes questionIds through unchanged', () => {
    const state = assembleQuizState(makeInput({ questionIds: ['a', 'b', 'c'] }))
    expect(state.questionIds).toEqual(['a', 'b', 'c'])
  })

  it('derives answeredIds as a Set of the answers map keys', () => {
    const answers = new Map<string, RecordedAnswer>([
      ['q1', { selectedOptionId: 'a', responseTimeMs: 1, state: 'saved' }],
      ['q2', { selectedOptionId: 'b', responseTimeMs: 2, state: 'saved' }],
    ])
    const state = assembleQuizState(makeInput({ p: makePipeline({ answers }) }))
    expect(state.answeredIds).toEqual(new Set(['q1', 'q2']))
  })

  it('derives isPinned from whether questionId is in pinnedQuestions', () => {
    const pinned = assembleQuizState(
      makeInput({ questionId: 'q1', pinnedQuestions: new Set(['q1']) }),
    )
    expect(pinned.isPinned).toBe(true)

    const notPinned = assembleQuizState(
      makeInput({ questionId: 'q1', pinnedQuestions: new Set(['q2']) }),
    )
    expect(notPinned.isPinned).toBe(false)
  })

  it('wires togglePin through to the provided callback', () => {
    const togglePin = vi.fn()
    const state = assembleQuizState(makeInput({ togglePin }))
    state.togglePin()
    expect(togglePin).toHaveBeenCalledOnce()
  })

  it('forwards isExam and the pipeline-derived submission fields', () => {
    const p = makePipeline({ submitting: true, pendingAction: 'submit', showFinishDialog: true })
    const state = assembleQuizState(makeInput({ isExam: true, p }))
    expect(state.isExam).toBe(true)
    expect(state.submitting).toBe(true)
    expect(state.pendingAction).toBe('submit')
    expect(state.showFinishDialog).toBe(true)
  })

  it('exposes the pipeline submitted flag so the leave guard can disarm after submit', () => {
    const p = makePipeline()
    expect(assembleQuizState(makeInput({ p })).submitted).toBe(p.submitted)
  })

  it('forwards the answer handlers from the pipeline unchanged', () => {
    const p = makePipeline()
    const state = assembleQuizState(makeInput({ p }))
    expect(state.handleSelectAnswer).toBe(p.handleSelectAnswer)
    expect(state.handleTextAnswer).toBe(p.handleTextAnswer)
    expect(state.handleDialogFillAnswer).toBe(p.handleDialogFillAnswer)
    expect(state.handleOrderingAnswer).toBe(p.handleOrderingAnswer)
    expect(state.handleDiagramLabelAnswer).toBe(p.handleDiagramLabelAnswer)
    expect(state.handleSubmit).toBe(p.handleSubmit)
    expect(state.handleSave).toBe(p.handleSave)
    expect(state.handleDiscard).toBe(p.handleDiscard)
    expect(state.navigate).toBe(p.navigate)
    expect(state.navigateTo).toBe(p.navigateTo)
    expect(state.error).toBe(p.error)
    expect(state.answering).toBe(p.answering)
    expect(state.feedback).toBe(p.feedback)
  })

  it('passes the question object through unchanged', () => {
    const state = assembleQuizState(makeInput({ question: QUESTION }))
    expect(state.question).toBe(QUESTION)
  })
})

describe('assembleQuizState — the state of the answers', () => {
  const answered = (state: RecordedAnswer['state']): RecordedAnswer => ({
    selectedOptionId: 'a',
    responseTimeMs: 1,
    state,
  })
  const withAnswer = (state: RecordedAnswer['state'], over: Partial<AssembleQuizStateInput> = {}) =>
    assembleQuizState(
      makeInput({ p: makePipeline({ answers: new Map([['q1', answered(state)]]) }), ...over }),
    )

  it.each([
    ['saved', true, true],
    ['sending', true, false],
    ['stale', true, false],
    ['saved', false, false],
  ] as const)('of a %s answer with isExam %s gives answerSaved %s', (state, isExam, saved) => {
    expect(withAnswer(state, { isExam }).answerSaved).toBe(saved)
  })

  it('counts only the answers on their way as unsaved', () => {
    expect(withAnswer('sending').answerSaves.unsaved).toBe(1)
    expect(withAnswer('stale').answerSaves.unsaved).toBe(0)
  })

  it('reports no saved answers in Discovery', () => {
    expect(withAnswer('saved').answerSaves.hasAnswers).toBe(true)
    expect(withAnswer('saved', { isDiscovery: true }).answerSaves.hasAnswers).toBe(false)
  })

  it('names refused questions by their place and gives the reason only at the question', () => {
    const p = makePipeline({ refusals: new Map([['q2', 'Reason']]) })
    const other = assembleQuizState(makeInput({ p }))
    expect(other.answerSaves.refusedNumbers).toEqual([2])
    expect(other.refusal).toBeNull()
    expect(assembleQuizState(makeInput({ p, questionId: 'q2' })).refusal).toBe('Reason')
  })
})
