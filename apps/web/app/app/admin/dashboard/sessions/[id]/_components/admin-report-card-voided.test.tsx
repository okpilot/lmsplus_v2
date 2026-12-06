import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminQuizReportSummary } from '@/lib/queries/quiz-report-types'

const { mockBreakdownProps } = vi.hoisted(() => ({ mockBreakdownProps: vi.fn() }))
vi.mock('@/app/app/quiz/report/_components/question-breakdown', () => ({
  QuestionBreakdown: () => <div data-testid="question-breakdown-stub" />,
}))
vi.mock('@/app/app/quiz/report/_components/staff-report-breakdown', () => ({
  StaffReportBreakdown: (p: unknown) => {
    mockBreakdownProps(p)
    return <div data-testid="question-breakdown" />
  },
}))

import { AdminReportCard } from './admin-report-card'

const summary: AdminQuizReportSummary = {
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
  voided: false,
  studentId: 'stu-1',
  studentName: 'Alice',
}
const props = {
  questions: [],
  page: 1,
  totalCount: 0,
  pageSize: 10,
  extensions: { status: 'ok' as const, extensions: [] },
}

beforeEach(() => mockBreakdownProps.mockClear())

describe('AdminReportCard voided', () => {
  it('shows Voided and passes the voided summary and zero total to the staff breakdown when voided with no answers', () => {
    render(<AdminReportCard {...props} summary={{ ...summary, voided: true }} />)
    expect(screen.getAllByText('Voided').length).toBeGreaterThan(0)
    expect(mockBreakdownProps.mock.calls[0]?.[0]).toMatchObject({
      summary: { voided: true },
      totalCount: 0,
    })
  })

  it('passes the answer count to the staff breakdown when voided with answers', () => {
    render(<AdminReportCard {...props} totalCount={2} summary={{ ...summary, voided: true }} />)
    expect(mockBreakdownProps.mock.calls[0]?.[0]).toMatchObject({
      summary: { voided: true },
      totalCount: 2,
    })
  })

  it('passes a non-voided summary to the staff breakdown when not voided', () => {
    render(<AdminReportCard {...props} summary={summary} />)
    expect(mockBreakdownProps.mock.calls[0]?.[0]).toMatchObject({
      summary: { voided: false },
      totalCount: 0,
    })
  })
})
