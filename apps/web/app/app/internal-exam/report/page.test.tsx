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

async function renderPage(voided: boolean) {
  mockLoad.mockResolvedValue({
    summary: { mode: 'internal_exam', voided },
    questions: [],
    totalCount: 0,
    page: 1,
  })
  render(await InternalExamReportPage({ searchParams: Promise.resolve({ session: 's' }) }))
}

beforeEach(() => vi.resetAllMocks())

describe('internal-exam report page voided', () => {
  it('renders no question breakdown when the summary is voided', async () => {
    await renderPage(true)
    expect(screen.getByTestId('result-summary')).toBeInTheDocument()
    expect(screen.queryByTestId('question-breakdown')).toBeNull()
  })

  it('renders the question breakdown when the summary is not voided', async () => {
    await renderPage(false)
    expect(screen.getByTestId('question-breakdown')).toBeInTheDocument()
  })
})
