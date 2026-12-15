import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalcMode, ImageMode, QuestionFilterValue, QuizMode } from '../types'

// ---- Mocks ----------------------------------------------------------------

const { mockUseQuizConfig, mockUseExamStart } = vi.hoisted(() => ({
  mockUseQuizConfig: vi.fn(),
  mockUseExamStart: vi.fn(),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

vi.mock('../_hooks/use-quiz-config', () => ({
  useQuizConfig: () => mockUseQuizConfig(),
}))

vi.mock('../_hooks/use-exam-start', () => ({
  useExamStart: () => mockUseExamStart(),
}))

// Sub-components are rendered by the real component — mock them with
// lightweight stand-ins so tests stay focused on the form's orchestration.
vi.mock('./subject-select', () => ({
  SubjectSelect: ({
    value,
    onValueChange,
  }: {
    value: string
    onValueChange: (v: string) => void
  }) => (
    <button
      type="button"
      data-testid="subject-select"
      data-value={value}
      onClick={() => onValueChange('sub-1')}
    >
      SubjectSelect
    </button>
  ),
}))

vi.mock('./mode-toggle', () => ({
  ModeToggle: ({
    value,
    onValueChange,
  }: {
    value: string
    onValueChange: (mode: string) => void
    examAvailable?: boolean
  }) => (
    <div data-testid="mode-toggle" data-value={value}>
      <button type="button" onClick={() => onValueChange('discovery')}>
        Discovery
      </button>
      <button type="button" onClick={() => onValueChange('study')}>
        Study
      </button>
      <button type="button" onClick={() => onValueChange('exam')}>
        Exam
      </button>
    </div>
  ),
}))

vi.mock('./question-filters', () => ({
  QuestionFilters: ({ unseenLabel }: { unseenLabel?: string }) => (
    <div data-testid="question-filters" data-unseen-label={unseenLabel ?? ''}>
      QuestionFilters
    </div>
  ),
}))

vi.mock('./question-count', () => ({
  QuestionCount: () => <div data-testid="question-count">QuestionCount</div>,
}))

vi.mock('./topic-tree', () => ({
  TopicTree: () => <div data-testid="topic-tree">TopicTree</div>,
}))

vi.mock('./exam-config-form', () => ({
  ExamConfigForm: ({
    subjectId,
    onSubjectChange,
  }: {
    subjectId: string
    onSubjectChange: (v: string) => void
  }) => (
    <button
      type="button"
      data-testid="exam-config-form"
      data-value={subjectId}
      onClick={() => onSubjectChange('sub-1')}
    >
      ExamConfigForm
    </button>
  ),
}))

vi.mock('./study-config-form', () => ({
  StudyConfigForm: ({
    unseenLabel,
    userId,
    header,
  }: {
    unseenLabel?: string
    userId?: string
    header?: ReactNode
  }) => (
    <div
      data-testid="study-config-form"
      data-unseen-label={unseenLabel ?? ''}
      data-user-id={userId ?? ''}
    >
      {header}
      StudyConfigForm
    </div>
  ),
}))

// ---- Subject under test ---------------------------------------------------

import type { BlockedStartState } from '../_hooks/use-blocked-start'
import { QuizConfigForm } from './quiz-config-form'

// ---- Fixtures -------------------------------------------------------------

const SUBJECTS = [
  { id: 'sub-1', code: '050', name: 'Meteorology', short: 'MET', questionCount: 30 },
]

function makeDefaultConfig(overrides: Partial<ReturnType<typeof buildDefaultConfig>> = {}) {
  return { ...buildDefaultConfig(), ...overrides }
}

type TopicItem = {
  id: string
  code: string
  name: string
  questionCount: number
  subtopics: { id: string; code: string; name: string; questionCount: number }[]
}

function buildDefaultConfig() {
  return {
    subjectId: '',
    mode: 'study' as QuizMode,
    setMode: vi.fn(),
    filters: ['all'] as QuestionFilterValue[],
    setFilters: vi.fn(),
    calcMode: 'all' as CalcMode,
    setCalcMode: vi.fn(),
    imageMode: 'all' as ImageMode,
    setImageMode: vi.fn(),
    count: 10,
    setCount: vi.fn(),
    availableCount: 100,
    topicTree: {
      topics: [] as TopicItem[],
      checkedTopics: new Set<string>(),
      checkedSubtopics: new Set<string>(),
      allSelected: false,
      isPending: false,
      totalQuestions: 0,
      selectedQuestionCount: 0,
      topicsFailed: false,
      retryTopics: vi.fn(),
      toggleTopic: vi.fn(),
      toggleSubtopic: vi.fn(),
      selectAll: vi.fn(),
    },
    filteredByTopic: null as Record<string, number> | null,
    filteredBySubtopic: null as Record<string, number> | null,
    loading: false,
    error: null as string | null,
    authError: false,
    countError: false,
    isPending: false,
    handleSubjectChange: vi.fn(),
    handleStart: vi.fn(),
    blocked: IDLE_BLOCKED,
  }
}

const IDLE_BLOCKED: BlockedStartState = {
  offer: null,
  saving: false,
  error: null,
  onAccept: vi.fn(),
}

const examStart = (over: Record<string, unknown> = {}) => ({
  loading: false,
  error: null,
  handleStart: vi.fn(),
  blocked: IDLE_BLOCKED,
  ...over,
})

// ---- Tests ----------------------------------------------------------------

describe('QuizConfigForm', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockUseQuizConfig.mockReturnValue(buildDefaultConfig())
    mockUseExamStart.mockReturnValue(examStart())
  })

  it('renders without crashing', () => {
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByTestId('subject-select')).toBeInTheDocument()
  })

  it('renders SubjectSelect and ModeToggle regardless of subject selection', () => {
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByTestId('subject-select')).toBeInTheDocument()
    expect(screen.getByTestId('mode-toggle')).toBeInTheDocument()
  })

  it('hides QuestionFilters and QuestionCount when no subject is selected', () => {
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.queryByTestId('question-filters')).not.toBeInTheDocument()
    expect(screen.queryByTestId('question-count')).not.toBeInTheDocument()
  })

  it('shows QuestionFilters and QuestionCount when a subject is selected', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1' }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByTestId('question-filters')).toBeInTheDocument()
    expect(screen.getByTestId('question-count')).toBeInTheDocument()
  })

  it('hides TopicTree when topics array is empty', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1' }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.queryByTestId('topic-tree')).not.toBeInTheDocument()
  })

  it('shows the topics failure alert instead of the tree and retries the selected subject', async () => {
    const retryTopics = vi.fn()
    const base = buildDefaultConfig()
    mockUseQuizConfig.mockReturnValue(
      makeDefaultConfig({
        subjectId: 'sub-1',
        topicTree: { ...base.topicTree, topicsFailed: true, retryTopics },
      }),
    )
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)

    expect(screen.getByRole('alert')).toHaveTextContent('Topics could not be loaded.')
    expect(screen.queryByTestId('topic-tree')).not.toBeInTheDocument()
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: 'Try again' }))
    expect(retryTopics).toHaveBeenCalledWith('sub-1')
  })

  it('shows no topics failure alert in exam mode', () => {
    const base = buildDefaultConfig()
    mockUseQuizConfig.mockReturnValue(
      makeDefaultConfig({
        mode: 'exam',
        subjectId: 'sub-1',
        topicTree: { ...base.topicTree, topicsFailed: true },
      }),
    )
    render(
      <QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={EXAM_SUBJECTS} />,
    )
    expect(screen.queryByText('Topics could not be loaded.')).not.toBeInTheDocument()
  })

  it('shows no topics failure alert when the subjects read failed', () => {
    const base = buildDefaultConfig()
    mockUseQuizConfig.mockReturnValue(
      makeDefaultConfig({
        mode: 'study',
        topicTree: { ...base.topicTree, topicsFailed: true },
      }),
    )
    render(<QuizConfigForm userId="test-user-id" subjects={[]} examSubjects={[]} subjectsFailed />)
    expect(screen.queryByText('Topics could not be loaded.')).not.toBeInTheDocument()
  })

  it('shows no topics alert when topics did not fail', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1' }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.queryByText('Topics could not be loaded.')).not.toBeInTheDocument()
  })

  it('shows TopicTree when topics are loaded', () => {
    mockUseQuizConfig.mockReturnValue(
      makeDefaultConfig({
        subjectId: 'sub-1',
        topicTree: {
          topics: [
            { id: 't1', code: '050-01', name: 'The Atmosphere', subtopics: [], questionCount: 10 },
          ],
          checkedTopics: new Set<string>(),
          checkedSubtopics: new Set<string>(),
          allSelected: false,
          isPending: false,
          totalQuestions: 10,
          selectedQuestionCount: 10,
          topicsFailed: false,
          retryTopics: vi.fn(),
          toggleTopic: vi.fn(),
          toggleSubtopic: vi.fn(),
          selectAll: vi.fn(),
        },
      }),
    )
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByTestId('topic-tree')).toBeInTheDocument()
  })

  it('disables Start Quiz button when no subject is selected', () => {
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByRole('button', { name: 'Start Quiz' })).toBeDisabled()
  })

  it('enables Start Quiz button when a subject is selected and not loading', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1' }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByRole('button', { name: 'Start Quiz' })).not.toBeDisabled()
  })

  it('shows "Starting..." text, disables the button, and marks it busy with a spinner while loading', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1', loading: true }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    const btn = screen.getByRole('button', { name: 'Starting...' })
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute('aria-busy', 'true')
    expect(btn.querySelector('svg[aria-hidden="true"].animate-spin')).not.toBeNull()
  })

  it('shows error message when the hook reports an error', () => {
    mockUseQuizConfig.mockReturnValue(
      makeDefaultConfig({ subjectId: 'sub-1', error: 'Not enough questions' }),
    )
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByText('Not enough questions')).toBeInTheDocument()
  })

  it('does not show error text when error is null', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1', error: null }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.queryByText(/not enough/i)).not.toBeInTheDocument()
  })

  it('shows session expired message and disables button when authError is true', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1', authError: true }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByText('Session expired. Please refresh the page.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start Quiz' })).toBeDisabled()
  })

  it('does not show session expired message when authError is falsy', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1', authError: false }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.queryByText('Session expired. Please refresh the page.')).not.toBeInTheDocument()
  })

  it('calls handleStart when Start Quiz button is clicked', async () => {
    const handleStart = vi.fn()
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1', handleStart }))
    const user = userEvent.setup()
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    await user.click(screen.getByRole('button', { name: 'Start Quiz' }))
    expect(handleStart).toHaveBeenCalledOnce()
  })

  it('disables Start Quiz button while a transition is pending', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1', isPending: true }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByRole('button', { name: 'Start Quiz' })).toBeDisabled()
  })

  // ---- role="alert" accessibility attribute --------------------------------

  it('renders the study-mode error paragraph with role="alert"', () => {
    mockUseQuizConfig.mockReturnValue(
      makeDefaultConfig({ subjectId: 'sub-1', error: 'Not enough questions' }),
    )
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    const alert = screen.getByRole('alert')
    expect(alert).toBeInTheDocument()
    expect(alert).toHaveTextContent('Not enough questions')
  })

  it('renders the authError paragraph with role="alert"', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1', authError: true }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    const alert = screen.getByRole('alert')
    expect(alert).toBeInTheDocument()
    expect(alert).toHaveTextContent('Session expired. Please refresh the page.')
  })

  it('shows a count-failure alert and disables Start Quiz when countError is true', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1', countError: true }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByRole('alert')).toHaveTextContent(
      "We couldn't count the questions. Please refresh the page.",
    )
    expect(screen.getByRole('button', { name: 'Start Quiz' })).toBeDisabled()
  })

  it('does not render a role="alert" element when there are no errors in study mode', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1' }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  // ---- Exam mode -----------------------------------------------------------

  const EXAM_SUBJECTS = [
    {
      id: 'sub-1',
      code: '050',
      name: 'Meteorology',
      short: 'MET',
      totalQuestions: 40,
      timeLimitSeconds: 3600,
      passMark: 75,
    },
  ]

  // ---- Discovery mode ---------------------------------------------------------

  it('shows the discovery configuration flow when discovery mode is selected', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'discovery' }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByTestId('study-config-form')).toBeInTheDocument()
  })

  it('keeps the mode toggle visible but hides the standard quiz setup in discovery mode', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'discovery' }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    // Toggle stays so the user can switch modes…
    expect(screen.getByTestId('mode-toggle')).toBeInTheDocument()
    // …but the standard quiz setup (topics, Start Quiz) is absent — discovery owns its own UI.
    expect(screen.queryByTestId('topic-tree')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /start quiz/i })).not.toBeInTheDocument()
  })

  it('shows the "Unseen" filter label in discovery mode', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'discovery' }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByTestId('study-config-form')).toHaveAttribute('data-unseen-label', 'Unseen')
  })

  it('scopes the discovery form to the current user', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'discovery' }))
    render(<QuizConfigForm userId="my-specific-user" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByTestId('study-config-form')).toHaveAttribute(
      'data-user-id',
      'my-specific-user',
    )
  })

  it('passes "Unanswered" as the filter label when in study mode and a subject is selected', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ subjectId: 'sub-1' }))
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(screen.getByTestId('question-filters')).toHaveAttribute(
      'data-unseen-label',
      'Unanswered',
    )
  })

  it('shows the normal study form after the mode is switched from discovery to study', async () => {
    const setMode = vi.fn()
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'discovery', setMode }))
    const user = userEvent.setup()
    const { rerender } = render(
      <QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />,
    )

    // Entry: discovery renders StudyConfigForm with the ModeToggle in its header (no SubjectSelect / Start Quiz)
    expect(screen.getByTestId('study-config-form')).toBeInTheDocument()
    expect(screen.queryByTestId('subject-select')).not.toBeInTheDocument()

    // Simulate the user clicking Study in the mode toggle
    await user.click(screen.getByRole('button', { name: 'Study' }))
    expect(setMode).toHaveBeenCalledWith('study')

    // Re-render with study mode active (what setMode would cause the hook to produce)
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'study', setMode }))
    rerender(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)

    // Study mode: normal form with SubjectSelect and Start Quiz — no StudyConfigForm
    expect(screen.getByTestId('subject-select')).toBeInTheDocument()
    expect(screen.queryByTestId('study-config-form')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start Quiz' })).toBeInTheDocument()
  })

  it('renders the Start Practice Exam button in exam mode', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'exam' }))
    render(
      <QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={EXAM_SUBJECTS} />,
    )
    expect(screen.getByRole('button', { name: 'Start Practice Exam' })).toBeInTheDocument()
  })

  it('renders the exam-mode error paragraph with role="alert"', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'exam' }))
    mockUseExamStart.mockReturnValue(examStart({ error: 'No exam config found for this subject' }))
    render(
      <QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={EXAM_SUBJECTS} />,
    )
    const alert = screen.getByRole('alert')
    expect(alert).toBeInTheDocument()
    expect(alert).toHaveTextContent('No exam config found for this subject')
  })

  it('does not render a role="alert" element when there are no errors in exam mode', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'exam' }))
    mockUseExamStart.mockReturnValue(examStart())
    render(
      <QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={EXAM_SUBJECTS} />,
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('disables Start Practice Exam button when no exam subject is selected', () => {
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'exam' }))
    render(
      <QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={EXAM_SUBJECTS} />,
    )
    // examSubjectId starts as '' (empty state) so button is disabled
    expect(screen.getByRole('button', { name: 'Start Practice Exam' })).toBeDisabled()
  })

  it('enables Start Practice Exam after the exam form selects a subject and runs handleStart on click', async () => {
    const handleStart = vi.fn()
    mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'exam' }))
    mockUseExamStart.mockReturnValue(examStart({ handleStart }))
    const user = userEvent.setup()
    render(
      <QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={EXAM_SUBJECTS} />,
    )

    expect(screen.getByRole('button', { name: 'Start Practice Exam' })).toBeDisabled()
    await user.click(screen.getByTestId('exam-config-form'))
    expect(screen.getByRole('button', { name: 'Start Practice Exam' })).not.toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Start Practice Exam' }))
    expect(handleStart).toHaveBeenCalledOnce()
  })

  it('offers to save the open practice quiz and start the new quiz when the start is blocked', () => {
    mockUseQuizConfig.mockReturnValue(
      makeDefaultConfig({
        subjectId: 'sub-1',
        error: 'Another session is active',
        blocked: { ...IDLE_BLOCKED, offer: { sessionId: 'b-1', subjectName: 'Air Law' } },
      }),
    )
    render(<QuizConfigForm userId="test-user-id" subjects={SUBJECTS} examSubjects={[]} />)
    expect(
      screen.getByRole('button', { name: 'Save quiz for later and start quiz' }),
    ).toBeInTheDocument()
  })

  // ---- subjectsFailed (#1761) ------------------------------------------------

  describe('when the subjects read failed', () => {
    const renderFailed = () =>
      render(
        <QuizConfigForm
          userId="test-user-id"
          subjects={[]}
          examSubjects={EXAM_SUBJECTS}
          subjectsFailed
        />,
      )

    it('shows the subjects alert and mode toggle, no Start Quiz or study form, in discovery mode', () => {
      mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'discovery' }))
      renderFailed()
      expect(screen.getByRole('alert')).toHaveTextContent('Quiz subjects could not be loaded.')
      expect(screen.getByTestId('mode-toggle')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /start quiz/i })).not.toBeInTheDocument()
      expect(screen.queryByTestId('study-config-form')).not.toBeInTheDocument()
    })

    it('shows the subjects alert in study mode', () => {
      mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'study' }))
      renderFailed()
      expect(screen.getByRole('alert')).toHaveTextContent('Quiz subjects could not be loaded.')
      expect(screen.queryByRole('button', { name: /start quiz/i })).not.toBeInTheDocument()
    })

    it('renders the exam form and Start Practice Exam, no alert, in exam mode', async () => {
      mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'exam' }))
      const user = userEvent.setup()
      renderFailed()
      expect(screen.getByTestId('exam-config-form')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Start Practice Exam' })).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await user.click(screen.getByTestId('exam-config-form'))
      expect(screen.getByRole('button', { name: 'Start Practice Exam' })).not.toBeDisabled()
    })

    it('shows the exam form after toggling to Exam and the alert again after toggling back', async () => {
      let mode: QuizMode = 'study'
      const setMode = vi.fn((m: QuizMode) => {
        mode = m
      })
      mockUseQuizConfig.mockImplementation(() => makeDefaultConfig({ mode, setMode }))
      const user = userEvent.setup()
      const { rerender } = renderFailed()
      const again = () =>
        rerender(
          <QuizConfigForm
            userId="test-user-id"
            subjects={[]}
            examSubjects={EXAM_SUBJECTS}
            subjectsFailed
          />,
        )

      await user.click(screen.getByRole('button', { name: 'Exam' }))
      again()
      expect(screen.getByTestId('exam-config-form')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Study' }))
      again()
      expect(screen.getByRole('alert')).toHaveTextContent('Quiz subjects could not be loaded.')
    })

    it('hides QuestionCount in study mode when a subject id is set', () => {
      mockUseQuizConfig.mockReturnValue(makeDefaultConfig({ mode: 'study', subjectId: 'sub-1' }))
      renderFailed()
      expect(screen.queryByTestId('question-count')).not.toBeInTheDocument()
    })

    it('hides TopicTree in study mode when topics are loaded', () => {
      mockUseQuizConfig.mockReturnValue(
        makeDefaultConfig({
          mode: 'study',
          subjectId: 'sub-1',
          topicTree: {
            ...buildDefaultConfig().topicTree,
            topics: [
              {
                id: 't1',
                code: '050-01',
                name: 'The Atmosphere',
                subtopics: [],
                questionCount: 10,
              },
            ],
          },
        }),
      )
      renderFailed()
      expect(screen.queryByTestId('topic-tree')).not.toBeInTheDocument()
    })

    it('offers no save-and-start button for a blocked start in study mode', () => {
      mockUseQuizConfig.mockReturnValue(
        makeDefaultConfig({
          mode: 'study',
          subjectId: 'sub-1',
          error: 'Another session is active',
          blocked: { ...IDLE_BLOCKED, offer: { sessionId: 'b-1', subjectName: 'Air Law' } },
        }),
      )
      renderFailed()
      expect(screen.getByRole('alert')).toHaveTextContent('Quiz subjects could not be loaded.')
      expect(
        screen.queryByRole('button', { name: 'Save quiz for later and start quiz' }),
      ).not.toBeInTheDocument()
    })

    it('shows no session expired message in study mode', () => {
      mockUseQuizConfig.mockReturnValue(
        makeDefaultConfig({ mode: 'study', subjectId: 'sub-1', authError: true }),
      )
      renderFailed()
      expect(screen.getByRole('alert')).toHaveTextContent('Quiz subjects could not be loaded.')
      expect(screen.queryByText(/session expired/i)).not.toBeInTheDocument()
    })
  })
})
