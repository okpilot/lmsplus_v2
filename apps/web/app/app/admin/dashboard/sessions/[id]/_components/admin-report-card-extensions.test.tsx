import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminQuizReportSummary } from '@/lib/queries/quiz-report-types'

const { mockExtensionsProps } = vi.hoisted(() => ({ mockExtensionsProps: vi.fn() }))
vi.mock('@/app/app/quiz/report/_components/result-summary', () => ({
  ResultSummary: () => <div data-testid="result-summary" />,
}))
vi.mock('@/app/app/quiz/report/_components/staff-extensions', () => ({
  StaffExtensions: (p: unknown) => {
    mockExtensionsProps(p)
    return <div data-testid="staff-extensions" />
  },
}))
vi.mock('@/app/app/quiz/report/_components/staff-report-breakdown', () => ({
  StaffReportBreakdown: () => <div data-testid="question-breakdown" />,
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
const extensions = {
  status: 'ok' as const,
  extensions: [
    {
      id: 'e1',
      addedMinutes: 5,
      grantedByName: 'Ivy',
      grantedAt: '2026-12-03T09:05:00Z',
      reason: 'Fire alarm',
    },
  ],
}

beforeEach(() => mockExtensionsProps.mockClear())

describe('AdminReportCard extensions', () => {
  it('passes the extensions to the staff extensions block', () => {
    render(
      <AdminReportCard
        summary={summary}
        questions={[]}
        page={1}
        totalCount={0}
        pageSize={10}
        extensions={extensions}
      />,
    )
    expect(mockExtensionsProps.mock.calls[0]?.[0]).toEqual({ extensions })
  })

  it('places the extensions block between the result summary and the breakdown', () => {
    render(
      <AdminReportCard
        summary={summary}
        questions={[]}
        page={1}
        totalCount={0}
        pageSize={10}
        extensions={extensions}
      />,
    )
    const result = screen.getByTestId('result-summary')
    const ext = screen.getByTestId('staff-extensions')
    const breakdown = screen.getByTestId('question-breakdown')
    expect(result.compareDocumentPosition(ext) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(ext.compareDocumentPosition(breakdown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
