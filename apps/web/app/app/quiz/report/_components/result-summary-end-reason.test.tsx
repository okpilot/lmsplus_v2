import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { QuizReportSummary } from '@/lib/queries/quiz-report-types'
import { ResultSummary } from './result-summary'

const summary = (over: Record<string, unknown>) =>
  ({
    sessionId: 'sess-1',
    mode: 'internal_exam',
    subjectName: 'Air Law',
    subjectCode: null,
    totalQuestions: 10,
    answeredQuestions: 0,
    answeredItems: 0,
    correctCount: 0,
    scorePercentage: 0,
    startedAt: '2026-03-12T10:00:00Z',
    endedAt: '2026-03-12T10:03:30Z',
    passed: null,
    timeLimitSeconds: null,
    voided: true,
    endReason: null,
    endReasonText: null,
    ...over,
  }) as unknown as QuizReportSummary

describe('ResultSummary voided card end reason (AC 12)', () => {
  it('shows "Ended by invigilator", never Voided, for misconduct', () => {
    render(<ResultSummary summary={summary({ endReason: 'misconduct' })} />)
    expect(screen.getByText('Ended by invigilator')).toBeInTheDocument()
    expect(screen.queryByText('Voided')).toBeNull()
    expect(screen.queryByText('Failed')).toBeNull()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it('shows Voided for technical', () => {
    render(<ResultSummary summary={summary({ endReason: 'technical' })} />)
    expect(screen.getAllByText('Voided').length).toBeGreaterThan(0)
    expect(screen.queryByText('Ended by invigilator')).toBeNull()
  })

  it('shows Voided for a null end reason', () => {
    render(<ResultSummary summary={summary({ endReason: null })} />)
    expect(screen.getAllByText('Voided').length).toBeGreaterThan(0)
  })
})
