import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockLoad } = vi.hoisted(() => ({ mockLoad: vi.fn() }))

vi.mock('./_loaders/load-internal-exam-report', () => ({ loadInternalExamReport: mockLoad }))
vi.mock('@/app/app/quiz/report/_components/result-summary', () => ({
  ResultSummary: () => <div data-testid="result-summary" />,
}))
vi.mock('@/app/app/quiz/report/_components/question-breakdown', () => ({
  QuestionBreakdown: () => <div data-testid="question-breakdown" />,
}))
vi.mock('./_components/report-footer', () => ({ ReportFooter: () => <div /> }))

import InternalExamReportPage from './page'

async function renderPage(summary: Record<string, unknown>) {
  mockLoad.mockResolvedValue({
    summary: { mode: 'internal_exam', ...summary },
    questions: [],
    totalCount: 0,
    page: 1,
  })
  render(await InternalExamReportPage({ searchParams: Promise.resolve({ session: 's' }) }))
}

beforeEach(() => vi.resetAllMocks())

describe('internal-exam report page end-reason banner', () => {
  it('shows the banner with the typed text above the summary for a misconduct end (AC 9, 12a)', async () => {
    await renderPage({
      voided: true,
      endReason: 'misconduct',
      endReasonText: 'Phone out',
      endActor: 'invigilator',
    })
    expect(screen.getByText('Ended by invigilator')).toBeInTheDocument()
    expect(screen.getByText('Reason: Phone out')).toBeInTheDocument()
    const banner = screen.getByText('Reason: Phone out').closest('[data-slot="alert"]')
    const card = screen.getByTestId('result-summary')
    expect(banner?.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('shows the administrator title for an admin misconduct end (AC 9)', async () => {
    await renderPage({
      voided: true,
      endReason: 'misconduct',
      endReasonText: 'Phone out',
      endActor: 'admin',
    })
    expect(screen.getByText('Ended by administrator')).toBeInTheDocument()
    expect(screen.queryByText('Ended by invigilator')).toBeNull()
  })

  it('shows the technical banner (AC 10)', async () => {
    await renderPage({ voided: true, endReason: 'technical', endReasonText: 'Power cut' })
    expect(screen.getByText('Reason: Power cut')).toBeInTheDocument()
  })

  it('shows no banner when endReason is null (AC 11)', async () => {
    await renderPage({ voided: true, endReason: null, endReasonText: null })
    expect(screen.getByTestId('result-summary')).toBeInTheDocument()
    expect(document.querySelector('[data-slot="alert"]')).toBeNull()
  })
})
