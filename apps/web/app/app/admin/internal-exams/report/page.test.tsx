import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockLoad } = vi.hoisted(() => ({ mockLoad: vi.fn() }))

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: vi.fn() }))
vi.mock('./_loaders/load-admin-internal-exam-report', () => ({
  loadAdminInternalExamReport: mockLoad,
}))
vi.mock('@/app/app/quiz/report/_components/result-summary', () => ({
  ResultSummary: () => <div data-testid="result-summary" />,
}))
vi.mock('@/app/app/quiz/report/_components/question-breakdown', () => ({
  QuestionBreakdown: () => <div data-testid="question-breakdown" />,
}))
vi.mock('./_components/admin-internal-exam-report-footer', () => ({
  AdminInternalExamReportFooter: () => <div />,
}))
vi.mock('./_components/admin-internal-exam-report-header', () => ({
  AdminInternalExamReportHeader: () => <div />,
}))

import AdminInternalExamReportPage from './page'

async function renderPage(voided: boolean) {
  mockLoad.mockResolvedValue({
    summary: { mode: 'internal_exam', voided, studentName: 'Alice' },
    questions: [],
    totalCount: 0,
    page: 1,
  })
  render(await AdminInternalExamReportPage({ searchParams: Promise.resolve({ session: 's' }) }))
}

beforeEach(() => vi.resetAllMocks())

describe('admin internal-exam report page voided', () => {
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
