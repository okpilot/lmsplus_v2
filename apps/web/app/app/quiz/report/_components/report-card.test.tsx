import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { QuizReportQuestion } from '@/lib/queries/quiz-report'
import type { QuizReportSummary } from '@/lib/queries/quiz-report-types'
import { ReportCard } from './report-card'

// ---- Mocks -----------------------------------------------------------------

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => ({ toString: () => '' }),
  usePathname: () => '/app/quiz/report',
}))

// ---- Fixtures ---------------------------------------------------------------

const mockSummary: QuizReportSummary = {
  sessionId: 'sess-1',
  mode: 'quick_quiz',
  subjectName: '050 — Meteorology',
  subjectCode: null,
  totalQuestions: 3,
  answeredQuestions: 2,
  answeredItems: 3,
  correctCount: 2,
  scorePercentage: 66.67,
  startedAt: '2026-03-12T10:00:00Z',
  endedAt: '2026-03-12T10:03:30Z',
  passed: null,
  voided: false,
  timeLimitSeconds: null,
  endReason: null,
  endActor: null,
  endReasonText: null,
}

const mockQuestions: QuizReportQuestion[] = [
  {
    questionId: 'q1',
    questionText: 'What is lift?',
    questionNumber: '050-01-001',
    questionType: 'multiple_choice',
    isCorrect: true,
    selectedOptionId: 'opt-a',
    correctOptionId: 'opt-a',
    options: [
      { id: 'opt-a', text: 'Upward force' },
      { id: 'opt-b', text: 'Downward force' },
    ],
    explanationText: 'Lift acts perpendicular to the relative wind.',
    explanationImageUrl: null,
    questionImageUrl: null,
    responseTimeMs: 3000,
  },
  {
    questionId: 'q2',
    questionText: 'What is drag?',
    questionNumber: '050-01-002',
    questionType: 'multiple_choice',
    isCorrect: false,
    selectedOptionId: 'opt-c',
    correctOptionId: 'opt-d',
    options: [
      { id: 'opt-c', text: 'Forward force' },
      { id: 'opt-d', text: 'Opposing force' },
    ],
    explanationText: null,
    explanationImageUrl: null,
    questionImageUrl: null,
    responseTimeMs: 5000,
  },
  {
    questionId: 'q3',
    questionText: 'What controls yaw?',
    questionNumber: null,
    questionType: 'multiple_choice',
    isCorrect: true,
    selectedOptionId: 'opt-e',
    correctOptionId: 'opt-e',
    options: [
      { id: 'opt-e', text: 'Rudder' },
      { id: 'opt-f', text: 'Ailerons' },
    ],
    explanationText: null,
    explanationImageUrl: null,
    questionImageUrl: null,
    responseTimeMs: 2500,
  },
]

const defaultProps = {
  summary: mockSummary,
  questions: mockQuestions,
  page: 1,
  totalCount: 3,
  pageSize: 10,
}

describe('ReportCard', () => {
  it('renders the score ring with rounded percentage', () => {
    render(<ReportCard {...defaultProps} />)
    expect(screen.getAllByText('67%').length).toBeGreaterThan(0)
  })

  it('displays subject name in stats', () => {
    render(<ReportCard {...defaultProps} />)
    expect(screen.getAllByText('050 — Meteorology').length).toBeGreaterThan(0)
  })

  it('uses answered items as the Correct denominator, not distinct answered questions', () => {
    // correctCount=2, answeredItems=3, answeredQuestions=2: the Correct line must read
    // 2 / 3 (correctCount / answeredItems). A swap to answeredQuestions would render 2 / 2.
    render(<ReportCard {...defaultProps} />)
    expect(screen.getAllByText('2 / 3').length).toBeGreaterThan(0)
    expect(screen.queryByText('2 / 2')).toBeNull()
  })

  it('skips questions that were never answered', () => {
    // totalQuestions=3, answeredQuestions=2 → Skipped = 1. A swap to answeredItems (3)
    // would render 0. The stat appears once per layout (desktop + mobile); both must agree.
    render(<ReportCard {...defaultProps} />)
    const skippedLabels = screen.getAllByText('Skipped')
    expect(skippedLabels).toHaveLength(2)
    for (const label of skippedLabels) {
      expect(label.closest('[data-slot="stat"]')?.querySelector('span')?.textContent).toBe('1')
    }
  })

  it('renders all question rows', () => {
    render(<ReportCard {...defaultProps} />)
    expect(screen.getByText(/What is lift/)).toBeDefined()
    expect(screen.getByText(/What is drag/)).toBeDefined()
    expect(screen.getByText(/What controls yaw/)).toBeDefined()
  })

  it('shows navigation links', () => {
    render(<ReportCard {...defaultProps} />)
    expect(screen.getByText('Quiz Reports')).toBeDefined()
    expect(screen.getByText('Start Another Quiz')).toBeDefined()
  })

  it('links Quiz Reports button to /app/reports', () => {
    render(<ReportCard {...defaultProps} />)
    const link = screen.getByText('Quiz Reports').closest('a')
    expect(link).toHaveAttribute('href', '/app/reports')
  })

  it('links the "Start Another Quiz" CTA to /app/quiz for a non-RT session', () => {
    render(<ReportCard {...defaultProps} />)
    const cta = screen.getByText('Start Another Quiz').closest('a')
    expect(cta).toHaveAttribute('href', '/app/quiz')
  })

  it('shows a Practice CTA linking to /app/vfr-rt for an RT subject session', () => {
    const rtProps = {
      ...defaultProps,
      summary: { ...mockSummary, mode: 'quick_quiz', subjectCode: 'RT' },
    }
    render(<ReportCard {...rtProps} />)
    expect(screen.getByText('VFR RT Practice Reports')).toBeDefined()
    const cta = screen.getByText('Start Another Practice').closest('a')
    expect(cta).toHaveAttribute('href', '/app/vfr-rt')
  })

  it('shows "Mixed" when subjectName is null', () => {
    const noSubject = { ...defaultProps, summary: { ...mockSummary, subjectName: null } }
    render(<ReportCard {...noSubject} />)
    expect(screen.getAllByText('Mixed').length).toBeGreaterThan(0)
  })

  it('shows question breakdown header with count', () => {
    render(<ReportCard {...defaultProps} />)
    expect(screen.getByText('Question Breakdown')).toBeDefined()
    expect(screen.getByText('3 questions')).toBeDefined()
  })
})
