import { describe, expect, it, vi } from 'vitest'
import type { SessionQuestion } from '@/app/app/_types/session'
import type { DraftAnswer } from '../../types'
import { type AssembleQuizStateInput, assembleQuizState } from './quiz-state-assembly'

const QUESTION = { id: 'q1' } as unknown as SessionQuestion

function makePipeline(overrides: Partial<AssembleQuizStateInput['p']> = {}) {
  return {
    feedback: new Map(),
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
    answers: new Map<string, DraftAnswer>(),
    questionIds: ['q1', 'q2'],
    pinnedQuestions: new Set<string>(),
    togglePin: vi.fn(),
    feedback: new Map(),
    p: makePipeline(),
    isExam: false,
    ...overrides,
  }
}

describe('assembleQuizState', () => {
  it('shows a background save error in the session panel but not as a submit error', () => {
    const state = assembleQuizState(makeInput({ saveError: 'Your progress could not be saved.' }))
    expect(state.error).toBe('Your progress could not be saved.')
    expect(state.submitError).toBeNull()
  })

  it('reports a check failure as both the panel error and the submit error', () => {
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
    const answers = new Map<string, DraftAnswer>([
      ['q1', { selectedOptionId: 'a', responseTimeMs: 1 }],
      ['q2', { selectedOptionId: 'b', responseTimeMs: 2 }],
    ])
    const state = assembleQuizState(makeInput({ answers }))
    expect(state.answeredCount).toBe(2)
  })

  it('returns existingAnswer for the current question id', () => {
    const answer: DraftAnswer = { selectedOptionId: 'a', responseTimeMs: 1 }
    const answers = new Map<string, DraftAnswer>([['q1', answer]])
    const state = assembleQuizState(makeInput({ answers, questionId: 'q1' }))
    expect(state.existingAnswer).toBe(answer)
  })

  it('returns undefined existingAnswer when the question has not been answered', () => {
    const state = assembleQuizState(makeInput({ answers: new Map(), questionId: 'q1' }))
    expect(state.existingAnswer).toBeUndefined()
  })

  it('returns currentFeedback from the merged feedback map, or null when absent', () => {
    const feedback = new Map([['q1', { isCorrect: true }]]) as never
    const state = assembleQuizState(makeInput({ questionId: 'q1', feedback }))
    expect(state.currentFeedback).toEqual({ isCorrect: true })

    const noFeedbackState = assembleQuizState(makeInput({ questionId: 'q9', feedback }))
    expect(noFeedbackState.currentFeedback).toBeNull()
  })

  it('passes questionIds through unchanged', () => {
    const state = assembleQuizState(makeInput({ questionIds: ['a', 'b', 'c'] }))
    expect(state.questionIds).toEqual(['a', 'b', 'c'])
  })

  it('derives answeredIds as a Set of the answers map keys', () => {
    const answers = new Map<string, DraftAnswer>([
      ['q1', { selectedOptionId: 'a', responseTimeMs: 1 }],
      ['q2', { selectedOptionId: 'b', responseTimeMs: 2 }],
    ])
    const state = assembleQuizState(makeInput({ answers }))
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
    const input = makeInput({ p })
    const state = assembleQuizState(input)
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
    expect(state.feedback).toBe(input.feedback)
  })

  it('opens the Finish dialog through the exam pipeline opener when it has one', () => {
    const openFinishDialog = vi.fn()
    const p = makePipeline({ openFinishDialog } as never)
    expect(assembleQuizState(makeInput({ p })).openFinishDialog).toBe(openFinishDialog)
  })

  it('falls back to setting the dialog open for the study pipeline', () => {
    const p = makePipeline()
    assembleQuizState(makeInput({ p })).openFinishDialog()
    expect(p.setShowFinishDialog).toHaveBeenCalledWith(true)
  })

  it('passes the question object through unchanged', () => {
    const state = assembleQuizState(makeInput({ question: QUESTION }))
    expect(state.question).toBe(QUESTION)
  })
})

describe('assembleQuizState — answerSaved', () => {
  const savedPipeline = () => makePipeline({ savedIds: new Set(['q1']) } as never)

  it('is true in an exam when the server has saved the current question', () => {
    const state = assembleQuizState(makeInput({ isExam: true, p: savedPipeline() }))
    expect(state.answerSaved).toBe(true)
  })

  it('is false in an exam when only another question is saved', () => {
    const p = makePipeline({ savedIds: new Set(['q2']) } as never)
    const state = assembleQuizState(makeInput({ isExam: true, questionId: 'q1', p }))
    expect(state.answerSaved).toBe(false)
  })

  it('is false outside an exam even when the pipeline holds a saved id', () => {
    const state = assembleQuizState(makeInput({ isExam: false, p: savedPipeline() }))
    expect(state.answerSaved).toBe(false)
  })
})

describe('assembleQuizState — answerStates', () => {
  const answerStates = new Map([
    ['q1', { kind: 'refused' as const, newId: 'b', oldId: 'a', reason: 'This session has ended.' }],
  ])

  it('passes the exam pipeline answer states through', () => {
    const p = makePipeline({ answerStates } as never)
    expect(assembleQuizState(makeInput({ isExam: true, p })).answerStates).toBe(answerStates)
  })

  it('is empty outside an exam even when the pipeline holds a state', () => {
    const p = makePipeline({ answerStates } as never)
    expect(assembleQuizState(makeInput({ isExam: false, p })).answerStates.size).toBe(0)
  })

  it('is empty for a study pipeline that has none', () => {
    expect(assembleQuizState(makeInput()).answerStates.size).toBe(0)
  })
})

describe('assembleQuizState — savingText', () => {
  const question = {
    id: 'q1',
    question_type: 'multiple_choice',
    options: [{ id: 'a' }, { id: 'b' }],
  } as unknown as SessionQuestion
  const answers = new Map<string, DraftAnswer>([
    ['q1', { selectedOptionId: 'b', responseTimeMs: 1 }],
  ])
  const resolving = new Map()
  const saving = () =>
    makePipeline({
      savingIds: new Set(['q1']),
      resolving,
      changingId: null,
      changeCount: 0,
    } as never)

  it('T6: names the answer being sent while the save of the question is in flight', () => {
    const state = assembleQuizState(makeInput({ isExam: true, question, answers, p: saving() }))
    expect(state.savingText).toBe('Sending answer B…')
    expect(state.canChange).toBe(false)
  })

  it('is null once the save ended', () => {
    const p = makePipeline({
      savingIds: new Set(),
      resolving,
      changingId: null,
      changeCount: 0,
    } as never)
    expect(
      assembleQuizState(makeInput({ isExam: true, question, answers, p })).savingText,
    ).toBeNull()
  })

  it('names the pin being sent, not the answer on screen, while a read-back resolves the question', () => {
    const p = makePipeline({
      savingIds: new Set(),
      resolving: new Map([['q1', { selectedOptionId: 'a' }]]),
      changingId: null,
      changeCount: 0,
    } as never)
    const state = assembleQuizState(makeInput({ isExam: true, question, answers, p }))
    expect(state.savingText).toBe('Sending answer A…')
    expect(state.canChange).toBe(false)
  })

  it('shows no text and turns Change Answer off while the read alone runs', () => {
    const p = makePipeline({
      savingIds: new Set(),
      resolving: new Map([['q1', undefined]]),
      changingId: null,
      changeCount: 0,
    } as never)
    const state = assembleQuizState(makeInput({ isExam: true, question, answers, p }))
    expect(state.savingText).toBeNull()
    expect(state.canChange).toBe(false)
  })

  it('allows a change when nothing is saving or resolving', () => {
    const p = makePipeline({
      savingIds: new Set(),
      resolving,
      changingId: null,
      changeCount: 0,
    } as never)
    const state = assembleQuizState(makeInput({ isExam: true, question, answers, p }))
    expect(state.canChange).toBe(true)
  })

  it('is null for another question in flight and outside an exam', () => {
    const other = makePipeline({
      savingIds: new Set(['q2']),
      resolving,
      changingId: null,
    } as never)
    expect(
      assembleQuizState(makeInput({ isExam: true, question, answers, p: other })).savingText,
    ).toBeNull()
    expect(
      assembleQuizState(makeInput({ isExam: false, question, answers, p: saving() })).savingText,
    ).toBeNull()
  })
})
