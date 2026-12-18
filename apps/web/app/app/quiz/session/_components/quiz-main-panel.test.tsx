import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuizState } from '../_hooks/use-quiz-state'
import type { AnswerState } from '../_utils/answer-state'

// ---- Mocks -----------------------------------------------------------------

vi.mock('@/app/app/_components/question-card', () => ({
  QuestionCard: ({ questionText }: { questionText: string }) => (
    <div data-testid="question-card">{questionText}</div>
  ),
}))

const mockAnswerOptionsOnSelectionChange = vi.fn()
vi.mock('@/app/app/_components/answer-options', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/app/_components/answer-options')>()),
  AnswerOptions: ({
    disabled,
    onSelectionChange,
  }: {
    options: { id: string; text: string }[]
    disabled: boolean
    selectedOptionId?: string | null
    correctOptionId?: string | null
    onSelectionChange?: (id: string | null) => void
  }) => {
    // Store the forwarded callback so tests can invoke it
    if (onSelectionChange) {
      mockAnswerOptionsOnSelectionChange.mockImplementation(onSelectionChange)
    }
    return <div data-testid="answer-options" data-disabled={String(disabled)} />
  },
}))

vi.mock('./quiz-tab-content', () => ({
  QuizTabContent: () => <div data-testid="quiz-tab-content" />,
}))

// Fixed payloads the mock inputs fire so a handler swap (text vs dialog) is detectable.
const SHORT_ANSWER_PAYLOAD = 'cleared to land'
const DIALOG_FILL_PAYLOAD = [{ index: 0, text: 'alpha' }]
const ORDERING_PAYLOAD = ['b', 'a']

vi.mock('./short-answer-input', () => ({
  ShortAnswerInput: ({
    onSubmit,
    disabled,
    submitting,
    submittedText,
    isCorrect,
    correctAnswer,
  }: {
    onSubmit: (text: string) => void
    disabled: boolean
    submitting?: boolean
    submittedText?: string | null
    isCorrect?: boolean | null
    correctAnswer?: string | null
  }) => (
    <div
      data-testid="short-answer-input"
      data-disabled={String(disabled)}
      data-submitting={String(submitting ?? false)}
      data-submitted-text={submittedText ?? ''}
      data-is-correct={String(isCorrect ?? '')}
      data-correct-answer={correctAnswer ?? ''}
    >
      <button
        type="button"
        data-testid="short-answer-submit"
        onClick={() => onSubmit(SHORT_ANSWER_PAYLOAD)}
      >
        submit
      </button>
    </div>
  ),
}))

vi.mock('./dialog-fill-input', () => ({
  DialogFillInput: ({
    onSubmit,
    disabled,
    submitting,
    submitted,
    submittedBlanks,
  }: {
    template: string
    onSubmit: (blanks: { index: number; text: string }[]) => void
    disabled: boolean
    submitting?: boolean
    submitted?: boolean
    submittedBlanks?: { index: number; text: string }[] | null
    blanks?: { index: number; isCorrect: boolean; canonical: string }[]
  }) => (
    <div
      data-testid="dialog-fill-input"
      data-disabled={String(disabled)}
      data-submitting={String(submitting ?? false)}
      data-submitted={String(submitted ?? false)}
      data-submitted-blanks={JSON.stringify(submittedBlanks ?? null)}
    >
      <button
        type="button"
        data-testid="dialog-fill-submit"
        onClick={() => onSubmit(DIALOG_FILL_PAYLOAD)}
      >
        submit
      </button>
    </div>
  ),
}))

vi.mock('./ordering-input', () => ({
  OrderingInput: ({
    items,
    onSubmit,
    disabled,
    submitting,
    submitted,
    submittedOrder,
  }: {
    items: { id: string; text: string }[]
    onSubmit: (order: string[]) => void
    disabled: boolean
    submitting?: boolean
    submitted?: boolean
    correctOrder?: string[]
    submittedOrder?: string[]
  }) => (
    <div
      data-testid="ordering-input"
      data-disabled={String(disabled)}
      data-submitting={String(submitting ?? false)}
      data-submitted={String(submitted ?? false)}
      data-submitted-order={JSON.stringify(submittedOrder ?? null)}
      data-items={JSON.stringify(items.map((it) => it.id))}
    >
      <button
        type="button"
        data-testid="ordering-submit"
        disabled={disabled || submitted}
        onClick={() => {
          if (disabled || submitted) return
          onSubmit(ORDERING_PAYLOAD)
        }}
      >
        submit
      </button>
    </div>
  ),
}))

// ---- Subject under test ----------------------------------------------------

import { QuizMainPanel } from './quiz-main-panel'

const NO_COMMENTS = {
  comments: [],
  isLoading: false,
  error: null,
  addComment: vi.fn(),
  removeComment: vi.fn(),
}

// ---- Helpers ---------------------------------------------------------------

const TWO_OPTIONS = [
  { id: 'a', text: 'A force' },
  { id: 'b', text: 'A weight' },
]

function makeState(overrides: Partial<QuizState> = {}): QuizState {
  return {
    currentIndex: 0,
    question: {
      id: 'q1',
      question_text: 'What is lift?',
      question_image_url: null,
      question_number: '050-01-01-001',
      explanation_text: null,
      explanation_image_url: null,
      options: [{ id: 'a', text: 'A force' }],
      question_type: 'multiple_choice',
    },
    questionId: 'q1',
    answeredCount: 0,
    existingAnswer: undefined,
    currentFeedback: null,
    questionIds: ['q1'],
    answeredIds: new Set<string>(),
    feedback: new Map(),
    pinnedQuestions: new Set<string>(),
    isPinned: false,
    handleSelectAnswer: vi.fn(),
    handleTextAnswer: vi.fn(),
    handleDialogFillAnswer: vi.fn(),
    handleOrderingAnswer: vi.fn(),
    navigateTo: vi.fn(),
    navigate: vi.fn(),
    togglePin: vi.fn(),
    error: null,
    submitting: false,
    submitted: { current: false },
    showFinishDialog: false,
    setShowFinishDialog: vi.fn(),
    handleSubmit: vi.fn(),
    handleSave: vi.fn(),
    handleDiscard: vi.fn(),
    ...overrides,
  } as unknown as QuizState
}

// ---- Tests -----------------------------------------------------------------

describe('QuizMainPanel', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns null when question is absent', () => {
    const s = makeState({ question: undefined })
    const { container } = render(
      <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders the question card with the current question text on the question tab', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={makeState()}
        activeTab="question"
        userId="test-user-id"
      />,
    )
    expect(screen.getByTestId('question-card')).toHaveTextContent('What is lift?')
  })

  it('renders answer options on the question tab', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={makeState()}
        activeTab="question"
        userId="test-user-id"
      />,
    )
    expect(screen.getByTestId('answer-options')).toBeInTheDocument()
  })

  it('shows error alert when s.error is set on the question tab', () => {
    const s = makeState({ error: 'Something went wrong' })
    render(
      <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
    expect(screen.getByText('Something went wrong').parentElement).toHaveClass('bg-danger-soft')
  })

  it('does not render error alert when s.error is null', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={makeState({ error: null })}
        activeTab="question"
        userId="test-user-id"
      />,
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('renders QuizTabContent instead of question card when tab is not question', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={makeState()}
        activeTab="explanation"
        userId="test-user-id"
      />,
    )
    expect(screen.getByTestId('quiz-tab-content')).toBeInTheDocument()
    expect(screen.queryByTestId('question-card')).not.toBeInTheDocument()
  })

  it('renders QuizTabContent for the comments tab', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={makeState()}
        activeTab="comments"
        userId="test-user-id"
      />,
    )
    expect(screen.getByTestId('quiz-tab-content')).toBeInTheDocument()
  })

  it('renders QuizTabContent for the statistics tab', () => {
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={makeState()}
        activeTab="statistics"
        userId="test-user-id"
      />,
    )
    expect(screen.getByTestId('quiz-tab-content')).toBeInTheDocument()
  })

  describe('onSelectionChange forwarding', () => {
    it('calls onSelectionChange when an answer is selected on the question tab', () => {
      const onSelectionChange = vi.fn()
      render(
        <QuizMainPanel
          comments={NO_COMMENTS}
          s={makeState()}
          activeTab="question"
          userId="test-user-id"
          onSelectionChange={onSelectionChange}
        />,
      )
      // The mock captured the forwarded callback — invoke it to confirm identity
      mockAnswerOptionsOnSelectionChange('opt-x')
      expect(onSelectionChange).toHaveBeenCalledWith('opt-x')
    })

    it('does not forward onSelectionChange when not on question tab', () => {
      const onSelectionChange = vi.fn()
      render(
        <QuizMainPanel
          comments={NO_COMMENTS}
          s={makeState()}
          activeTab="explanation"
          userId="test-user-id"
          onSelectionChange={onSelectionChange}
        />,
      )
      // QuizTabContent is rendered instead of AnswerOptions — callback not wired up
      expect(screen.queryByTestId('answer-options')).not.toBeInTheDocument()
    })
  })

  describe('answer input per question type', () => {
    it('shows a free-text answer field for a short_answer question', () => {
      const s = makeState({
        question: {
          id: 'q-sa',
          question_text: 'What does ATC say?',
          question_image_url: null,
          question_number: '050-01-01-002',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'short_answer',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: null,
          diagram_config: null,
        },
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      expect(screen.getByTestId('short-answer-input')).toBeInTheDocument()
      expect(screen.queryByTestId('answer-options')).not.toBeInTheDocument()
      expect(screen.queryByTestId('dialog-fill-input')).not.toBeInTheDocument()
    })

    it('submits the typed text answer for a short_answer question', async () => {
      const handleTextAnswer = vi.fn()
      const s = makeState({
        question: {
          id: 'q-sa',
          question_text: 'What does ATC say?',
          question_image_url: null,
          question_number: '050-01-01-002',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'short_answer',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: null,
          diagram_config: null,
        },
        handleTextAnswer,
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      await userEvent.click(screen.getByTestId('short-answer-submit'))
      expect(handleTextAnswer).toHaveBeenCalledWith('cleared to land')
    })

    it('submits the filled blanks for a dialog_fill question', async () => {
      const handleDialogFillAnswer = vi.fn()
      const s = makeState({
        question: {
          id: 'q-df',
          question_text: 'Complete the ATC dialog',
          question_image_url: null,
          question_number: '050-01-01-003',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'dialog_fill',
          dialog_template: '[atc] {{0}} runway {{1}}.',
          blanks_safe: [{ index: 0 }, { index: 1 }],
          ordering_items: null,
          diagram_config: null,
        },
        handleDialogFillAnswer,
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      await userEvent.click(screen.getByTestId('dialog-fill-submit'))
      expect(handleDialogFillAnswer).toHaveBeenCalledWith([{ index: 0, text: 'alpha' }])
    })

    it('shows a fill-in-the-blanks dialog field for a dialog_fill question', () => {
      const s = makeState({
        question: {
          id: 'q-df2',
          question_text: 'Complete the ATC dialog',
          question_image_url: null,
          question_number: '050-01-01-003',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'dialog_fill',
          dialog_template: '[atc] {{0}} runway {{1}}.',
          blanks_safe: [{ index: 0 }, { index: 1 }],
          ordering_items: null,
          diagram_config: null,
        },
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      expect(screen.getByTestId('dialog-fill-input')).toBeInTheDocument()
      expect(screen.queryByTestId('answer-options')).not.toBeInTheDocument()
      expect(screen.queryByTestId('short-answer-input')).not.toBeInTheDocument()
    })

    it('shows the transcript alone, with no scene text above it, for a dialog_fill question', () => {
      // The exam's Part 2 task sheet shows nothing above the dialogue. `question_text` still holds
      // the scene for the admin list, so the guard is that it does not reach the student here.
      const s = makeState({
        question: {
          id: 'q-df3',
          question_text: 'Engine start-up at Portoroz.',
          question_image_url: null,
          question_number: '050-01-01-003',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'dialog_fill',
          dialog_template: '[atc] {{0}} runway {{1}}.',
          blanks_safe: [{ index: 0 }, { index: 1 }],
          ordering_items: null,
          diagram_config: null,
        },
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      expect(screen.queryByTestId('question-card')).not.toBeInTheDocument()
      expect(screen.queryByText('Engine start-up at Portoroz.')).not.toBeInTheDocument()
      expect(screen.getByTestId('dialog-fill-input')).toBeInTheDocument()
    })

    it('shows a sortable list for an ordering question', async () => {
      const s = makeState({
        question: {
          id: 'q-ord',
          question_text: 'Order the MAYDAY call',
          question_image_url: null,
          question_number: '050-01-01-004',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'ordering',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: [
            { id: 'a', text: 'first' },
            { id: 'b', text: 'second' },
          ],
          diagram_config: null,
        },
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      expect(await screen.findByTestId('ordering-input')).toBeInTheDocument()
      expect(screen.queryByTestId('answer-options')).not.toBeInTheDocument()
      expect(screen.queryByTestId('dialog-fill-input')).not.toBeInTheDocument()
    })

    it('submits the chosen item order for an ordering question', async () => {
      const handleOrderingAnswer = vi.fn()
      const s = makeState({
        question: {
          id: 'q-ord',
          question_text: 'Order the MAYDAY call',
          question_image_url: null,
          question_number: '050-01-01-004',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'ordering',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: [
            { id: 'a', text: 'first' },
            { id: 'b', text: 'second' },
          ],
          diagram_config: null,
        },
        handleOrderingAnswer,
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      await userEvent.click(await screen.findByTestId('ordering-submit'))
      expect(handleOrderingAnswer).toHaveBeenCalledWith(['b', 'a'])
    })

    it('locks ordering submission when an answer already exists', async () => {
      const handleOrderingAnswer = vi.fn()
      const s = makeState({
        question: {
          id: 'q-ord',
          question_text: 'Order the MAYDAY call',
          question_image_url: null,
          question_number: '050-01-01-004',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'ordering',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: [
            { id: 'a', text: 'first' },
            { id: 'b', text: 'second' },
          ],
          diagram_config: null,
        },
        existingAnswer: { order: ['a', 'b'], responseTimeMs: 700 },
        handleOrderingAnswer,
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      expect(await screen.findByTestId('ordering-input')).toHaveAttribute('data-submitted', 'true')
      // The prior arrangement must be forwarded so the per-slot badges align on revisit.
      expect(await screen.findByTestId('ordering-input')).toHaveAttribute(
        'data-submitted-order',
        JSON.stringify(['a', 'b']),
      )
      // The lock must actually prevent submission, not just flip the flag: clicking the
      // (now-disabled) submit must not fire the handler for an already-answered question.
      await userEvent.click(await screen.findByTestId('ordering-submit'))
      expect(handleOrderingAnswer).not.toHaveBeenCalled()
    })

    it('renders an ordering question with its item ids in the delivered order', async () => {
      // Regression guard: the mock previously ignored `items`, so QuizMainPanel
      // could render an empty list and all existing tests would still pass. The
      // data-items attribute now exposes the rendered ids so this gap is visible.
      const s = makeState({
        question: {
          id: 'q-ord',
          question_text: 'Order the MAYDAY call',
          question_image_url: null,
          question_number: '050-01-01-004',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'ordering',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: [
            { id: 'a', text: 'first' },
            { id: 'b', text: 'second' },
          ],
          diagram_config: null,
        },
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      // The item ids from question.ordering_items must reach OrderingInput unchanged.
      expect((await screen.findByTestId('ordering-input')).getAttribute('data-items')).toBe(
        JSON.stringify(['a', 'b']),
      )
    })

    it('shows multiple-choice options for a multiple_choice question', () => {
      const s = makeState({
        question: {
          id: 'q-mc',
          question_text: 'What is lift?',
          question_image_url: null,
          question_number: '050-01-01-001',
          explanation_text: null,
          explanation_image_url: null,
          options: [{ id: 'a', text: 'A force' }],
          question_type: 'multiple_choice',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: null,
          diagram_config: null,
        },
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      expect(screen.getByTestId('answer-options')).toBeInTheDocument()
      expect(screen.queryByTestId('short-answer-input')).not.toBeInTheDocument()
      expect(screen.queryByTestId('dialog-fill-input')).not.toBeInTheDocument()
    })

    it('fails closed with an unsupported-type message for an unknown question type', () => {
      // A type not wired into AnswerInput at all (loader drift producing a value
      // outside the QuestionType union) must not be reinterpreted as MC and submit
      // an MC-shaped payload. diagram_label is now a REAL, wired type — use a
      // genuinely bogus value so this still exercises the UNKNOWN-type branch.
      const s = makeState({
        question: {
          id: 'q-future',
          question_text: 'A not-yet-supported question',
          question_image_url: null,
          question_number: '050-01-01-099',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'not_a_real_type',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: null,
          diagram_config: null,
        },
      } as unknown as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      expect(screen.getByRole('alert')).toHaveTextContent('not yet supported')
      expect(screen.queryByTestId('answer-options')).not.toBeInTheDocument()
    })

    it('shows the short-answer loading state while a per-answer check is in flight', () => {
      const s = makeState({
        question: {
          id: 'q-sa',
          question_text: 'short q',
          question_image_url: null,
          question_number: '050-01-01-002',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'short_answer',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: null,
          diagram_config: null,
        },
        answering: true,
        submitting: false,
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      const input = screen.getByTestId('short-answer-input')
      // A session-level submit is not in flight, so the field stays editable...
      expect(input).toHaveAttribute('data-disabled', 'false')
      // ...but the per-answer check is running, so the spinner shows.
      expect(input).toHaveAttribute('data-submitting', 'true')
    })

    it('shows incorrect short-answer feedback with the revealed correct answer', () => {
      const s = makeState({
        question: {
          id: 'q-sa',
          question_text: 'short q',
          question_image_url: null,
          question_number: '050-01-01-002',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'short_answer',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: null,
          diagram_config: null,
        },
        existingAnswer: { responseText: 'cleared', responseTimeMs: 400 },
        currentFeedback: {
          questionType: 'short_answer',
          isCorrect: false,
          correctAnswer: 'cleared to land',
          explanationText: null,
          explanationImageUrl: null,
        },
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      const input = screen.getByTestId('short-answer-input')
      expect(input).toHaveAttribute('data-submitted-text', 'cleared')
      expect(input).toHaveAttribute('data-is-correct', 'false')
      expect(input).toHaveAttribute('data-correct-answer', 'cleared to land')
    })

    it('does not reveal a grading outcome when the recorded feedback is for another question type', () => {
      const s = makeState({
        question: {
          id: 'q-sa',
          question_text: 'short q',
          question_image_url: null,
          question_number: '050-01-01-002',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'short_answer',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: null,
          diagram_config: null,
        },
        currentFeedback: {
          questionType: 'multiple_choice',
          isCorrect: true,
          correctOptionId: 'opt-a',
          explanationText: null,
          explanationImageUrl: null,
        },
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      const input = screen.getByTestId('short-answer-input')
      expect(input).toHaveAttribute('data-is-correct', '')
    })

    it('renders the short-answer input without an alert for a non-MC question in exam mode', () => {
      const s = makeState({
        isExam: true,
        examMode: 'vfr_rt_exam',
        question: {
          id: 'q-sa',
          question_text: 'What does ATC say?',
          question_image_url: null,
          question_number: '050-01-01-002',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'short_answer',
          dialog_template: null,
          blanks_safe: null,
          ordering_items: null,
          diagram_config: null,
        },
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      expect(screen.getByTestId('short-answer-input')).toBeEnabled()
      expect(screen.queryByText(/not yet supported/i)).not.toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('locks dialog-fill submission when an answer already exists', () => {
      const s = makeState({
        question: {
          id: 'q-df',
          question_text: 'dialog q',
          question_image_url: null,
          question_number: '050-01-01-003',
          explanation_text: null,
          explanation_image_url: null,
          options: [],
          question_type: 'dialog_fill',
          dialog_template: '[atc] {{0}}.',
          blanks_safe: [{ index: 0 }],
          ordering_items: null,
          diagram_config: null,
        },
        existingAnswer: {
          blankAnswers: [{ index: 0, text: 'alpha' }],
          responseTimeMs: 600,
        },
      } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      const input = screen.getByTestId('dialog-fill-input')
      expect(input).toHaveAttribute('data-submitted', 'true')
      // data-submitted alone is driven by the `submitted` prop, which predates the resume fix —
      // it stays true even if the answer never reaches the input. Assert the answer itself.
      expect(input).toHaveAttribute(
        'data-submitted-blanks',
        JSON.stringify([{ index: 0, text: 'alpha' }]),
      )
    })
  })

  describe('answer options stay enabled during a per-question RPC', () => {
    // Regression guard for the fix in quiz-main-panel.tsx:
    // Before the fix: disabled={s.submitting || s.answering}
    // After the fix:  disabled={s.submitting}
    //
    // When s.answering is true (a per-question checkAnswer RPC is in flight) but
    // s.submitting is false (the session submit has not started), the answer options
    // for the *current* question must NOT be disabled — the user navigated to a new
    // question mid-RPC and must be able to answer it.

    it('does not disable answer options when a per-question RPC is in flight but session submit has not started', () => {
      // answering=true means a checkAnswer RPC is in flight for some question.
      // submitting=false means the final session submit has not been triggered.
      const s = makeState({ answering: true, submitting: false } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      expect(screen.getByTestId('answer-options')).toHaveAttribute('data-disabled', 'false')
    })

    it('disables answer options when the session submit is in progress', () => {
      // submitting=true means the final quiz submission RPC is in flight —
      // no more answers should be accepted.
      const s = makeState({ answering: false, submitting: true } as Partial<QuizState>)
      render(
        <QuizMainPanel comments={NO_COMMENTS} s={s} activeTab="question" userId="test-user-id" />,
      )
      expect(screen.getByTestId('answer-options')).toHaveAttribute('data-disabled', 'true')
    })
  })
})

describe('QuizMainPanel — unconfirmed notice', () => {
  type Notice = 'changed' | 'first' | { state: AnswerState } | null

  function panel(notice: Notice, overrides: Partial<QuizState> = {}, options = TWO_OPTIONS) {
    const base = makeState({ isExam: true, ...overrides } as Partial<QuizState>)
    const s = { ...base, question: { ...base.question, options } } as QuizState
    render(
      <QuizMainPanel
        comments={NO_COMMENTS}
        s={s}
        activeTab="question"
        userId="test-user-id"
        {...({ unconfirmedNotice: notice } as object)}
      />,
    )
  }
  const text = () => screen.getByTestId('unconfirmed-notice')
  const REASON = 'This session has already ended.'

  it('says the saved answer counts when a changed pick was not confirmed', () => {
    panel('changed')
    expect(text()).toHaveTextContent(
      'You did not confirm your new choice. Your saved answer counts until you confirm. Choose Change Answer to pick again.',
    )
  })

  it('says the question counts as unanswered when a first pick was not confirmed', () => {
    panel('first')
    expect(text()).toHaveTextContent(
      'You picked an answer but did not confirm it. This question counts as unanswered.',
    )
  })

  it('T1: names both answers by the letters on screen, the reason, and the answer that counts', () => {
    panel({ state: { kind: 'refused', newId: 'b', oldId: 'a', reason: REASON } })
    expect(text()).toHaveTextContent(`Answer B was not recorded: ${REASON} Answer A still counts.`)
  })

  it('T4: a refused first answer has no answer', () => {
    panel({ state: { kind: 'refused', newId: 'b', reason: REASON } })
    expect(text()).toHaveTextContent(
      `Answer B was not recorded: ${REASON} This question has no answer.`,
    )
  })

  it('T3: a change the student continued without', () => {
    panel({ state: { kind: 'continued', newId: 'b', oldId: 'a' } })
    expect(text()).toHaveTextContent(
      'You continued without sending answer B. Answer A still counts.',
    )
  })

  it('T5: tells a mock exam student where the result shows which answer counted', () => {
    panel(
      {
        state: {
          kind: 'unknown',
          acknowledged: { id: 'a' },
          uncertain: [{ id: 'b' }],
          reason: REASON,
        },
      },
      {
        examMode: 'mock_exam',
      } as Partial<QuizState>,
    )
    expect(text()).toHaveTextContent(
      `We cannot tell if answer A or answer B counts: ${REASON} Your result shows which answer counted.`,
    )
  })

  it('T5: tells an internal exam student to tell the invigilator now', () => {
    panel(
      {
        state: {
          kind: 'unknown',
          acknowledged: { id: 'a' },
          uncertain: [{ id: 'b' }],
          reason: REASON,
        },
      },
      {
        examMode: 'internal_exam',
      } as Partial<QuizState>,
    )
    expect(text()).toHaveTextContent(
      `We cannot tell if answer A or answer B counts: ${REASON} Tell your invigilator now.`,
    )
  })

  it('uses the mock exam sentence for VFR RT and when the mode is not set', () => {
    panel({ state: { kind: 'unknown', acknowledged: { id: 'a' }, uncertain: [{ id: 'b' }] } }, {
      examMode: 'vfr_rt_exam',
    } as Partial<QuizState>)
    expect(text()).toHaveTextContent(
      'We cannot tell if answer A or answer B counts. Your result shows',
    )
  })

  it('names no letters for a question without lettered options', () => {
    panel({ state: { kind: 'refused', reason: REASON } }, {}, [])
    expect(text()).toHaveTextContent(
      `Your new answer was not recorded: ${REASON} This question has no answer.`,
    )
  })

  it('shows no notice when there is none', () => {
    panel(null)
    expect(screen.queryByTestId('unconfirmed-notice')).not.toBeInTheDocument()
  })
})
