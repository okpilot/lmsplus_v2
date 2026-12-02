import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { QuizReportSummary } from '@/lib/queries/quiz-report-types'

vi.mock('./question-breakdown', () => ({
  QuestionBreakdown: () => <div data-testid="question-breakdown" />,
}))

import { ReportCard } from './report-card'

const summary: QuizReportSummary = {
  sessionId: 'sess-1',
  mode: 'internal_exam',
  subjectName: 'Air Law',
  subjectCode: null,
  totalQuestions: 3,
  answeredQuestions: 0,
  answeredItems: 0,
  correctCount: 0,
  scorePercentage: 0,
  startedAt: '2026-03-12T10:00:00Z',
  endedAt: '2026-03-12T10:03:30Z',
  passed: null,
  timeLimitSeconds: null,
  endReason: null,
  endActor: null,
  endReasonText: null,
  voided: false,
}
const props = { questions: [], page: 1, totalCount: 0, pageSize: 10 }

describe('ReportCard voided', () => {
  it('renders no question breakdown when the summary is voided', () => {
    render(<ReportCard {...props} summary={{ ...summary, voided: true }} />)
    expect(screen.queryByTestId('question-breakdown')).toBeNull()
    expect(screen.getAllByText('Voided').length).toBeGreaterThan(0)
  })

  it('renders the question breakdown when the summary is not voided', () => {
    render(<ReportCard {...props} summary={summary} />)
    expect(screen.getByTestId('question-breakdown')).toBeInTheDocument()
  })
})
