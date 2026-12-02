import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { QuizReportSummary } from '@/lib/queries/quiz-report-types'
import { ResultSummary } from './result-summary'

function makeSummary(overrides: Partial<QuizReportSummary> = {}): QuizReportSummary {
  return {
    sessionId: 'sess-1',
    mode: 'internal_exam',
    subjectName: 'Air Law',
    subjectCode: null,
    totalQuestions: 10,
    answeredQuestions: 10,
    answeredItems: 10,
    correctCount: 7,
    scorePercentage: 70,
    startedAt: '2026-03-12T10:00:00Z',
    endedAt: '2026-03-12T10:03:30Z',
    passed: null,
    timeLimitSeconds: null,
    endReason: null,
    endActor: null,
    endReasonText: null,
    voided: false,
    ...overrides,
  }
}

describe('ResultSummary voided', () => {
  it('shows Voided with no percentage, no ring and no stats when voided', () => {
    render(
      <ResultSummary
        summary={makeSummary({ voided: true, passed: null, scorePercentage: 0, correctCount: 0 })}
      />,
    )
    expect(screen.getAllByText('Voided').length).toBeGreaterThan(0)
    expect(screen.queryByText(/%/)).toBeNull()
    expect(screen.queryByText('Failed')).toBeNull()
    expect(screen.queryByText('Passed')).toBeNull()
    expect(screen.queryByText('Skipped')).toBeNull()
    expect(screen.queryByText('Correct')).toBeNull()
  })

  it('still shows the subject title when voided', () => {
    render(<ResultSummary summary={makeSummary({ voided: true, subjectName: 'Air Law' })} />)
    expect(screen.getAllByText('Air Law').length).toBeGreaterThan(0)
  })

  it('shows Passed and not Voided when not voided and passed', () => {
    render(<ResultSummary summary={makeSummary({ voided: false, passed: true })} />)
    expect(screen.getByText('Passed')).toBeInTheDocument()
    expect(screen.queryByText('Voided')).toBeNull()
  })

  it('shows Failed and not Voided when not voided and failed', () => {
    render(<ResultSummary summary={makeSummary({ voided: false, passed: false })} />)
    expect(screen.getByText('Failed')).toBeInTheDocument()
    expect(screen.queryByText('Voided')).toBeNull()
  })

  it('leaves a study session (passed null, not voided) unchanged: ring, no badge', () => {
    render(
      <ResultSummary
        summary={makeSummary({
          mode: 'quick_quiz',
          voided: false,
          passed: null,
          scorePercentage: 70,
        })}
      />,
    )
    expect(screen.getAllByText('70%').length).toBeGreaterThan(0)
    expect(screen.queryByText('Voided')).toBeNull()
    expect(screen.queryByText('Passed')).toBeNull()
    expect(screen.queryByText('Failed')).toBeNull()
  })
})
