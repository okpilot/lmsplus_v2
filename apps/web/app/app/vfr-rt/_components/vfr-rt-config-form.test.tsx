import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'

// ---- Mocks ----------------------------------------------------------------

const { mockUseQuizConfig, mockHandleStart, mockSetMode } = vi.hoisted(() => ({
  mockUseQuizConfig: vi.fn(),
  mockHandleStart: vi.fn(),
  mockSetMode: vi.fn(),
}))

vi.mock('@/app/app/quiz/_hooks/use-quiz-config', () => ({
  useQuizConfig: (...args: unknown[]) => mockUseQuizConfig(...args),
}))

vi.mock('./vfr-rt-exam-panel', () => ({
  VfrRtExamPanel: ({ questionCount }: { questionCount: number | null }) => (
    <div data-testid="exam-panel" data-question-count={questionCount ?? ''} />
  ),
}))

// ---- Subject under test ---------------------------------------------------

import { VfrRtConfigForm } from './vfr-rt-config-form'

// ---- Fixtures ---------------------------------------------------------------

const SUBJECT_ID = 'subj-rt'
const SUBJECTS = [{ id: SUBJECT_ID, code: 'RT', name: 'VFR RT', short: 'RT', questionCount: 0 }]
const INITIAL_TOPICS: TopicWithSubtopics[] = []

function renderForm(
  overrides: {
    subjects?: typeof SUBJECTS
    initialTopics?: typeof INITIAL_TOPICS
    examAvailable?: boolean
    questionCount?: number | null
  } = {},
) {
  return render(
    <VfrRtConfigForm
      subjectId={SUBJECT_ID}
      subjects={overrides.subjects ?? SUBJECTS}
      initialTopics={overrides.initialTopics ?? INITIAL_TOPICS}
      exam={{
        available: overrides.examAvailable ?? false,
        questionCount: overrides.questionCount ?? null,
      }}
    />,
  )
}

function buildMockTopicTree(overrides: Record<string, unknown> = {}) {
  return {
    topics: [] as {
      id: string
      code: string
      name: string
      questionCount: number
      subtopics: []
    }[],
    checkedTopics: new Set<string>(),
    checkedSubtopics: new Set<string>(),
    allSelected: false,
    isPending: false,
    totalQuestions: 0,
    selectedQuestionCount: 0,
    loadTopics: vi.fn(),
    toggleTopic: vi.fn(),
    toggleSubtopic: vi.fn(),
    selectAll: vi.fn(),
    reset: vi.fn(),
    getSelectedTopicIds: vi.fn(() => [] as string[]),
    getSelectedSubtopicIds: vi.fn(() => [] as string[]),
    ...overrides,
  }
}

function buildMockConfig(overrides: Record<string, unknown> = {}) {
  return {
    subjectId: SUBJECT_ID,
    mode: 'study',
    setMode: mockSetMode,
    filters: ['all'],
    setFilters: vi.fn(),
    calcMode: 'all',
    setCalcMode: vi.fn(),
    imageMode: 'all',
    setImageMode: vi.fn(),
    count: 10,
    setCount: vi.fn(),
    availableCount: 10,
    topicTree: buildMockTopicTree(),
    filteredByTopic: null,
    filteredBySubtopic: null,
    loading: false,
    error: null,
    authError: false,
    countError: false,
    isPending: false,
    handleSubjectChange: vi.fn(),
    handleStart: mockHandleStart,
    blocked: { offer: null, saving: false, error: null, onAccept: vi.fn() },
    ...overrides,
  }
}

// ---- Lifecycle --------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
  mockUseQuizConfig.mockReturnValue(buildMockConfig())
})

// ---- Mode toggle --------------------------------------------------------------

describe('VfrRtConfigForm — mode toggle', () => {
  it('locks the config to the RT subject in study mode', () => {
    // The session handoff derives subjectName/subjectCode from the server-built subject
    // (see VfrRtSetup) whose id must equal subjectId — assert that handoff-critical invariant,
    // and that the RSC-fetched subjects/initialTopics props pass straight through.
    renderForm()
    expect(mockUseQuizConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        initialSubjectId: SUBJECT_ID,
        initialMode: 'study',
        subjects: SUBJECTS,
        initialTopics: INITIAL_TOPICS,
      }),
    )
  })

  it('renders Study as the active mode', () => {
    renderForm()
    expect(screen.getByRole('button', { name: /study/i })).toHaveAttribute('aria-pressed', 'true')
  })

  it('renders Discovery disabled', () => {
    renderForm()
    expect(screen.getByRole('button', { name: /discovery/i })).toBeDisabled()
  })

  it('renders Practice Exam disabled when the org has no enabled RT exam config', () => {
    renderForm({ examAvailable: false })
    expect(screen.getByRole('button', { name: /practice exam/i })).toBeDisabled()
  })

  it('renders Practice Exam enabled when the org has an enabled RT exam config', () => {
    renderForm({ examAvailable: true })
    expect(screen.getByRole('button', { name: /practice exam/i })).not.toBeDisabled()
  })

  it('shows the exam panel instead of the practice start button in exam mode', () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ mode: 'exam' }))
    renderForm({ examAvailable: true })
    expect(screen.getByTestId('exam-panel')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /start practice/i })).toBeNull()
    expect(screen.queryByText('Unanswered')).toBeNull()
  })

  it('passes the exam question count to the exam panel', () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ mode: 'exam' }))
    renderForm({ examAvailable: true, questionCount: 25 })
    expect(screen.getByTestId('exam-panel')).toHaveAttribute('data-question-count', '25')
  })

  it('does not show the exam panel in study mode', () => {
    renderForm({ examAvailable: true })
    expect(screen.queryByTestId('exam-panel')).toBeNull()
  })
})

// ---- Filters --------------------------------------------------------------

describe('VfrRtConfigForm — filters', () => {
  it('labels the unseen filter "Unanswered"', () => {
    renderForm()
    expect(screen.getByText('Unanswered')).toBeInTheDocument()
  })

  // Radiotelephony has no calculation or image questions, so the "Only …" toggles would
  // yield an empty pool and the "Exclude …" ones do nothing (#1189).
  it('does not offer the calculation or image preferences', () => {
    renderForm()
    expect(screen.queryByText(/calculation questions/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/with an image/i)).not.toBeInTheDocument()
  })
})

// ---- Topics --------------------------------------------------------------

describe('VfrRtConfigForm — topics', () => {
  it('renders topic names without EASA codes', () => {
    mockUseQuizConfig.mockReturnValue(
      buildMockConfig({
        topicTree: buildMockTopicTree({
          topics: [
            { id: 'p1', code: 'P1_ACRONYMS', name: 'Acronyms', questionCount: 5, subtopics: [] },
          ],
          checkedTopics: new Set(['p1']),
          totalQuestions: 5,
          selectedQuestionCount: 5,
          allSelected: true,
        }),
        availableCount: 5,
      }),
    )
    renderForm()
    expect(screen.getByText('Acronyms')).toBeInTheDocument()
    expect(screen.queryByText(/P1_ACRONYMS/)).not.toBeInTheDocument()
  })

  it('passes initialTopicsFailed through to the quiz config', () => {
    render(
      <VfrRtConfigForm
        subjectId={SUBJECT_ID}
        subjects={SUBJECTS}
        initialTopics={[]}
        initialTopicsFailed
        exam={{ available: false, questionCount: null }}
      />,
    )
    expect(mockUseQuizConfig).toHaveBeenCalledWith(
      expect.objectContaining({ initialTopicsFailed: true }),
    )
  })

  it('shows the topics failure alert and retries the locked subject', async () => {
    const retryTopics = vi.fn()
    mockUseQuizConfig.mockReturnValue(
      buildMockConfig({ topicTree: buildMockTopicTree({ topicsFailed: true, retryTopics }) }),
    )
    renderForm()

    expect(screen.getByRole('alert')).toHaveTextContent('Topics could not be loaded.')
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: 'Try again' }))
    expect(retryTopics).toHaveBeenCalledWith(SUBJECT_ID)
  })

  it('does not render the topic tree or count when no topics are loaded yet', () => {
    renderForm()
    expect(screen.queryByText(/questions available/i)).not.toBeInTheDocument()
  })
})

// ---- Start Practice button --------------------------------------------------------------

describe('VfrRtConfigForm — Start Practice button', () => {
  it('is disabled when no questions are available', () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ availableCount: 0 }))
    renderForm()
    expect(screen.getByRole('button', { name: /start practice/i })).toBeDisabled()
  })

  it('is enabled when questions are available', () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ availableCount: 10 }))
    renderForm()
    expect(screen.getByRole('button', { name: /start practice/i })).not.toBeDisabled()
  })

  it('is disabled while a start is in progress', () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ loading: true }))
    renderForm()
    expect(screen.getByRole('button', { name: /starting/i })).toBeDisabled()
  })

  it('starts the practice session when Start Practice is clicked', async () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ availableCount: 10 }))
    const user = userEvent.setup()
    renderForm()
    await user.click(screen.getByRole('button', { name: /start practice/i }))
    expect(mockHandleStart).toHaveBeenCalled()
  })

  it('is disabled while topics or filter counts are loading', () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ isPending: true, availableCount: 10 }))
    renderForm()
    expect(screen.getByRole('button', { name: /start practice/i })).toBeDisabled()
  })

  it('is disabled when the session has expired', () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ authError: true, availableCount: 10 }))
    renderForm()
    expect(screen.getByRole('button', { name: /start practice/i })).toBeDisabled()
  })
})

// ---- Error display --------------------------------------------------------------

describe('VfrRtConfigForm — error display', () => {
  it('renders an error alert when session start fails', () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ error: 'No questions available' }))
    renderForm()
    expect(screen.getByRole('alert')).toHaveTextContent('No questions available')
  })

  it('renders an auth-error alert when the session has expired', () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ authError: true }))
    renderForm()
    expect(screen.getByRole('alert')).toHaveTextContent(/session expired/i)
  })

  it('renders a count-failure alert and disables Start practice when the count failed', () => {
    mockUseQuizConfig.mockReturnValue(buildMockConfig({ countError: true, availableCount: 10 }))
    renderForm()
    expect(screen.getByRole('alert')).toHaveTextContent(
      "We couldn't count the questions. Please refresh the page.",
    )
    expect(screen.getByRole('button', { name: /start practice/i })).toBeDisabled()
  })

  it('does not render an error alert when there is no error', () => {
    renderForm()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows no topics failure alert in exam mode', () => {
    mockUseQuizConfig.mockReturnValue(
      buildMockConfig({ mode: 'exam', topicTree: buildMockTopicTree({ topicsFailed: true }) }),
    )
    renderForm()
    expect(screen.queryByText('Topics could not be loaded.')).not.toBeInTheDocument()
  })
})
