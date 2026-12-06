import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockLoad, mockGate, mockSummaryProps, mockBreakdownProps, mockExtensionsProps } =
  vi.hoisted(() => ({
    mockLoad: vi.fn(),
    mockGate: vi.fn(),
    mockSummaryProps: vi.fn(),
    mockBreakdownProps: vi.fn(),
    mockExtensionsProps: vi.fn(),
  }))
const SITTING = '00000000-0000-4000-a000-0000000000a1'

vi.mock('@/app/app/invigilation/staff-or-load-failure', () => ({ gateStaff: mockGate }))
vi.mock('./_loaders/load-invigilation-report', () => ({ loadInvigilationReport: mockLoad }))
vi.mock('@/app/app/quiz/report/_components/result-summary', () => ({
  ResultSummary: (p: { summary: unknown }) => {
    mockSummaryProps(p)
    return <div data-testid="result-summary" />
  },
}))
vi.mock('@/app/app/quiz/report/_components/question-breakdown', () => ({
  QuestionBreakdown: () => <div data-testid="question-breakdown-stub" />,
}))
vi.mock('@/app/app/quiz/report/_components/staff-report-breakdown', () => ({
  StaffReportBreakdown: (p: unknown) => {
    mockBreakdownProps(p)
    return <div data-testid="question-breakdown" />
  },
}))
vi.mock('@/app/app/quiz/report/_components/staff-extensions', () => ({
  StaffExtensions: (p: unknown) => {
    mockExtensionsProps(p)
    return <div data-testid="staff-extensions" />
  },
}))
vi.mock('./_components/invigilation-report-header', () => ({
  InvigilationReportHeader: (p: { studentName: string | null }) => (
    <div data-testid="report-header">{p.studentName}</div>
  ),
}))

import InvigilationReportPage from './page'

beforeEach(() => {
  vi.resetAllMocks()
  mockGate.mockResolvedValue(undefined)
  mockLoad.mockResolvedValue({
    summary: { mode: 'internal_exam', voided: false, studentName: 'Alice Candidate' },
    questions: [],
    totalCount: 0,
    page: 1,
    extensions: { status: 'ok', extensions: [] },
  })
})

async function renderPage(search: Record<string, string> = { session: 's1', page: '2' }) {
  render(
    await InvigilationReportPage({
      params: Promise.resolve({ sittingId: SITTING }),
      searchParams: Promise.resolve(search),
    }),
  )
}

describe('invigilation report page', () => {
  it('gates on staff before loading', async () => {
    await renderPage()
    expect(mockGate).toHaveBeenCalled()
    expect(mockGate.mock.invocationCallOrder[0] ?? 0).toBeLessThan(
      mockLoad.mock.invocationCallOrder[0] ?? 0,
    )
  })

  it('passes the sitting id, session and page params to the loader', async () => {
    await renderPage()
    expect(mockLoad).toHaveBeenCalledWith({ sittingId: SITTING, sessionId: 's1', pageParam: '2' })
  })

  it('renders the header, summary and breakdown', async () => {
    await renderPage()
    expect(screen.getByTestId('report-header')).toHaveTextContent('Alice Candidate')
    expect(screen.getByTestId('result-summary')).toBeInTheDocument()
    expect(screen.getByTestId('question-breakdown')).toBeInTheDocument()
  })

  it('passes the loaded extensions to the staff extensions block', async () => {
    const extensions = { status: 'ok', extensions: [{ id: 'e1', addedMinutes: 5 }] }
    mockLoad.mockResolvedValue({
      summary: { mode: 'internal_exam', voided: false, studentName: 'Alice Candidate' },
      questions: [],
      totalCount: 0,
      page: 1,
      extensions,
    })
    await renderPage()
    expect(mockExtensionsProps.mock.calls[0]?.[0]).toEqual({ extensions })
  })

  it('places the extensions block between the result summary and the breakdown', async () => {
    await renderPage()
    const summary = screen.getByTestId('result-summary')
    const ext = screen.getByTestId('staff-extensions')
    const breakdown = screen.getByTestId('question-breakdown')
    expect(summary.compareDocumentPosition(ext) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(ext.compareDocumentPosition(breakdown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders the staff breakdown with the loaded questions for a voided attempt with one answer, summary stays voided', async () => {
    const questions = [{ questionId: 'q1' }]
    mockLoad.mockResolvedValue({
      summary: { mode: 'internal_exam', voided: true, studentName: 'Alice Candidate' },
      questions,
      totalCount: 1,
      page: 1,
    })
    await renderPage()
    expect(mockSummaryProps.mock.calls[0]?.[0].summary.voided).toBe(true)
    expect(screen.getByTestId('question-breakdown')).toBeInTheDocument()
    expect(mockBreakdownProps.mock.calls[0]?.[0]).toMatchObject({
      summary: { voided: true },
      questions,
      totalCount: 1,
      page: 1,
    })
  })

  it('passes the voided summary and a zero total to the staff breakdown for a voided attempt with no answers', async () => {
    mockLoad.mockResolvedValue({
      summary: { mode: 'internal_exam', voided: true, studentName: 'Alice Candidate' },
      questions: [],
      totalCount: 0,
      page: 1,
    })
    await renderPage()
    expect(mockBreakdownProps.mock.calls[0]?.[0]).toMatchObject({
      summary: { voided: true },
      totalCount: 0,
    })
  })

  it('passes a non-voided summary to the staff breakdown for a non-voided empty report', async () => {
    await renderPage()
    expect(mockBreakdownProps.mock.calls[0]?.[0]).toMatchObject({
      summary: { voided: false },
      totalCount: 0,
    })
  })
})
