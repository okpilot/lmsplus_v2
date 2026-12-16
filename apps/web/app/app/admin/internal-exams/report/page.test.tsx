import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockLoad,
  mockSummaryProps,
  mockBreakdownProps,
  mockExtensionsProps,
  mockHeaderProps,
  mockFooterProps,
} = vi.hoisted(() => ({
  mockHeaderProps: vi.fn(),
  mockFooterProps: vi.fn(),
  mockExtensionsProps: vi.fn(),
  mockLoad: vi.fn(),
  mockSummaryProps: vi.fn(),
  mockBreakdownProps: vi.fn(),
}))

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: vi.fn() }))
vi.mock('./_loaders/load-admin-internal-exam-report', () => ({
  loadAdminInternalExamReport: mockLoad,
}))
vi.mock('@/app/app/quiz/report/_components/result-summary', () => ({
  ResultSummary: (p: { summary: unknown }) => {
    mockSummaryProps(p)
    return <div data-testid="result-summary" />
  },
}))
vi.mock('@/app/app/quiz/report/_components/staff-extensions', () => ({
  StaffExtensions: (p: unknown) => {
    mockExtensionsProps(p)
    return <div data-testid="staff-extensions" />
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
vi.mock('./_components/admin-internal-exam-report-footer', () => ({
  AdminInternalExamReportFooter: (p: unknown) => {
    mockFooterProps(p)
    return <div />
  },
}))
vi.mock('./_components/admin-internal-exam-report-header', () => ({
  AdminInternalExamReportHeader: (p: unknown) => {
    mockHeaderProps(p)
    return <div />
  },
}))

import AdminInternalExamReportPage from './page'

const EXTENSIONS = { status: 'ok', extensions: [{ id: 'e1' }] }

async function renderPage(voided: boolean, totalCount = 0, sitting?: string | string[]) {
  mockLoad.mockResolvedValue({
    summary: { mode: 'internal_exam', voided, studentName: 'Alice' },
    questions: [],
    totalCount,
    page: 1,
    extensions: EXTENSIONS,
  })
  render(
    await AdminInternalExamReportPage({ searchParams: Promise.resolve({ session: 's', sitting }) }),
  )
}

beforeEach(() => vi.resetAllMocks())

describe('admin internal-exam report page voided', () => {
  it('passes the voided summary to ResultSummary and the staff breakdown when voided with no answers', async () => {
    await renderPage(true, 0)
    expect(screen.getByTestId('result-summary')).toBeInTheDocument()
    expect(mockSummaryProps.mock.calls[0]?.[0].summary.voided).toBe(true)
    expect(mockBreakdownProps.mock.calls[0]?.[0]).toMatchObject({
      summary: { voided: true },
      totalCount: 0,
    })
  })

  it('passes the voided summary and the answer count to the staff breakdown when voided with answers', async () => {
    await renderPage(true, 2)
    expect(mockBreakdownProps.mock.calls[0]?.[0]).toMatchObject({
      summary: { voided: true },
      totalCount: 2,
    })
  })

  it('passes a non-voided summary to the staff breakdown when not voided', async () => {
    await renderPage(false, 0)
    expect(mockBreakdownProps.mock.calls[0]?.[0]).toMatchObject({
      summary: { voided: false },
      totalCount: 0,
    })
  })

  it('renders StaffExtensions with the loader extensions between the summary and the breakdown', async () => {
    await renderPage(false, 0)
    expect(mockExtensionsProps.mock.calls[0]?.[0]).toMatchObject({ extensions: EXTENSIONS })
    const order = screen
      .getAllByTestId(/^(result-summary|staff-extensions|question-breakdown)$/)
      .map((el) => el.getAttribute('data-testid'))
    expect(order).toEqual(['result-summary', 'staff-extensions', 'question-breakdown'])
  })
})

describe('admin internal-exam report page sitting param', () => {
  const SIT = '11111111-2222-4333-8444-555555555555'

  it('passes a valid sitting id to the header and footer', async () => {
    await renderPage(false, 0, SIT)
    expect(mockHeaderProps.mock.calls[0]?.[0]).toMatchObject({ sittingId: SIT })
    expect(mockFooterProps.mock.calls[0]?.[0]).toMatchObject({ sittingId: SIT })
    expect(mockLoad).toHaveBeenCalledWith(expect.objectContaining({ sittingId: SIT }))
  })

  it.each([['not-a-uuid'], [[SIT, SIT]], [undefined]])('treats %j as absent', async (value) => {
    await renderPage(false, 0, value)
    expect(mockHeaderProps.mock.calls[0]?.[0].sittingId).toBeUndefined()
    expect(mockFooterProps.mock.calls[0]?.[0].sittingId).toBeUndefined()
    expect(mockLoad.mock.calls[0]?.[0].sittingId).toBeUndefined()
  })
})
