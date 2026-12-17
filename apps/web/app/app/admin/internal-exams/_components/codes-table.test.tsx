import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InternalExamCodeRow } from '../types'

const { mockReplace, mockUseSearchParams } = vi.hoisted(() => ({
  mockReplace: vi.fn(),
  mockUseSearchParams: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace }),
  usePathname: () => '/app/admin/internal-exams',
  useSearchParams: mockUseSearchParams,
}))

vi.mock('lucide-react', () => ({
  ChevronLeft: () => <span data-testid="icon-chevron-left" />,
  ChevronRight: () => <span data-testid="icon-chevron-right" />,
  CircleAlert: () => <span data-testid="icon-circle-alert" />,
  CircleCheck: () => <span data-testid="icon-circle-check" />,
}))

vi.mock('@/components/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string
    onValueChange: (v: string) => void
    children: React.ReactNode
    items?: { value: string; label: string }[]
  }) => (
    <select
      data-testid="status-select"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      {children}
    </select>
  ),
  SelectTrigger: ({ 'aria-label': ariaLabel }: { 'aria-label'?: string }) => (
    <button type="button" aria-label={ariaLabel} />
  ),
  SelectValue: ({ placeholder }: { placeholder?: string }) => <span>{placeholder ?? ''}</span>,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}))

// Mock VoidCodeDialog so clicking Void simply records the codeId.
const { mockDialogProps } = vi.hoisted(() => ({ mockDialogProps: vi.fn() }))
vi.mock('./void-code-dialog', () => ({
  VoidCodeDialog: (props: { codeId: string | null; open: boolean }) => {
    mockDialogProps(props)
    return props.open ? <div data-testid="void-dialog">{props.codeId}</div> : null
  },
}))

// Stub the leaf button so tests don't pull in the real 'use server' email action chain.
vi.mock('./send-code-email-button', () => ({
  SendCodeEmailButton: () => null,
}))

import { CodesTable } from './codes-table'

const baseRow: InternalExamCodeRow = {
  id: 'code-1',
  code: 'ABCD-1234-X',
  subjectId: 'subj-1',
  subjectName: 'Air Law',
  studentId: 'stu-1',
  studentName: 'Alice',
  studentEmail: 'alice@example.com',
  issuedBy: 'admin-1',
  issuedAt: '2026-04-28T10:00:00.000Z',
  expiresAt: '2026-04-29T10:00:00.000Z',
  consumedAt: null,
  consumedSessionId: null,
  voidedAt: null,
  voidedBy: null,
  voidReason: null,
  emailedAt: null,
  status: 'active',
  sessionEndedAt: null,
  sessionDeletedAt: null,
  sittingId: null,
  sittingEntryId: null,
}

beforeEach(() => {
  vi.resetAllMocks()
  mockUseSearchParams.mockReturnValue(new URLSearchParams())
})

describe('CodesTable', () => {
  it('renders empty state when no rows', () => {
    render(<CodesTable rows={[]} totalCount={0} pageSize={25} />)
    expect(screen.getByText('No codes found')).toBeInTheDocument()
  })

  it('renders the empty message with the shared empty description', () => {
    render(<CodesTable rows={[]} totalCount={0} pageSize={25} />)
    expect(screen.getByText('No codes found')).toHaveAttribute('data-slot', 'empty-description')
  })

  it('renders code, student, subject', () => {
    render(<CodesTable rows={[baseRow]} totalCount={0} pageSize={25} />)
    expect(screen.getByText('ABCD-1234-X')).toBeInTheDocument()
    expect(screen.getByText('Alice')).toBeInTheDocument()
    expect(screen.getByText('Air Law')).toBeInTheDocument()
  })

  it('shows active status text for active codes', () => {
    render(<CodesTable rows={[baseRow]} totalCount={0} pageSize={25} />)
    expect(
      within(screen.getByRole('row', { name: /ABCD-1234-X/ })).getByText('Active'),
    ).toBeInTheDocument()
  })

  it('shows finished status when consumed and session ended', () => {
    const finished: InternalExamCodeRow = {
      ...baseRow,
      status: 'consumed',
      consumedAt: '2026-04-28T11:00:00.000Z',
      consumedSessionId: 'sess-1',
      sessionEndedAt: '2026-04-28T11:30:00.000Z',
    }
    render(<CodesTable rows={[finished]} totalCount={0} pageSize={25} />)
    expect(
      within(screen.getByRole('row', { name: /ABCD-1234-X/ })).getByText('Finished'),
    ).toBeInTheDocument()
  })

  it('shows in-progress status when consumed but session still in progress', () => {
    const inProg: InternalExamCodeRow = {
      ...baseRow,
      status: 'consumed',
      consumedAt: '2026-04-28T11:00:00.000Z',
      consumedSessionId: 'sess-1',
      sessionEndedAt: null,
    }
    render(<CodesTable rows={[inProg]} totalCount={0} pageSize={25} />)
    expect(
      within(screen.getByRole('row', { name: /ABCD-1234-X/ })).getByText('In progress'),
    ).toBeInTheDocument()
  })

  it('disables Void button for finished (session ended) codes', () => {
    const finished: InternalExamCodeRow = {
      ...baseRow,
      status: 'consumed',
      sessionEndedAt: '2026-04-28T11:30:00.000Z',
    }
    render(<CodesTable rows={[finished]} totalCount={0} pageSize={25} />)
    const btn = screen.getByRole('button', { name: 'Void' })
    expect((btn as HTMLButtonElement).disabled).toBe(true)
  })

  it('disables Void button for already-voided codes', () => {
    const voided: InternalExamCodeRow = {
      ...baseRow,
      status: 'voided',
      voidedAt: '2026-04-28T11:00:00.000Z',
    }
    render(<CodesTable rows={[voided]} totalCount={0} pageSize={25} />)
    const btn = screen.getByRole('button', { name: 'Void' })
    expect((btn as HTMLButtonElement).disabled).toBe(true)
  })

  it('enables Void for active codes', () => {
    render(<CodesTable rows={[baseRow]} totalCount={0} pageSize={25} />)
    const btn = screen.getByRole('button', { name: 'Void' })
    expect((btn as HTMLButtonElement).disabled).toBe(false)
  })

  it('opens void dialog with the row id when Void is clicked', async () => {
    const user = userEvent.setup({ delay: null })
    render(<CodesTable rows={[baseRow]} totalCount={0} pageSize={25} />)
    await user.click(screen.getByRole('button', { name: 'Void' }))
    expect(screen.getByTestId('void-dialog').textContent).toBe('code-1')
  })

  const setLiveSearch = (search: string) =>
    Object.defineProperty(window, 'location', { value: { search }, writable: true })

  it('navigates with status query param when status filter changes', async () => {
    const user = userEvent.setup({ delay: null })
    setLiveSearch('')
    render(<CodesTable rows={[baseRow]} totalCount={0} pageSize={25} />)
    await user.selectOptions(screen.getByTestId('status-select'), 'voided')
    expect(mockReplace).toHaveBeenCalledWith('/app/admin/internal-exams?status=voided')
  })

  it('removes status query param when "all" is selected', async () => {
    const user = userEvent.setup({ delay: null })
    setLiveSearch('?status=active')
    mockUseSearchParams.mockReturnValue(new URLSearchParams('status=active'))
    render(<CodesTable rows={[baseRow]} status="active" totalCount={0} pageSize={25} />)
    await user.selectOptions(screen.getByTestId('status-select'), '__all__')
    expect(mockReplace).toHaveBeenCalledWith('/app/admin/internal-exams')
  })

  it('resets to the first page and keeps a param another hook instance wrote just before', async () => {
    const user = userEvent.setup({ delay: null })
    // The useSearchParams snapshot is stale: it lacks tab, which only the live URL holds.
    setLiveSearch('?status=active&codesPage=3&tab=codes')
    mockUseSearchParams.mockReturnValue(new URLSearchParams('status=active&codesPage=3'))
    render(<CodesTable rows={[baseRow]} status="active" totalCount={0} pageSize={25} />)
    await user.selectOptions(screen.getByTestId('status-select'), 'voided')
    const url = mockReplace.mock.calls[0]?.[0] as string
    const params = new URLSearchParams(url.slice(url.indexOf('?')))
    expect(Object.fromEntries(params)).toEqual({ status: 'voided', tab: 'codes' })
  })

  it('shows pagination controls when codes span more than one page', () => {
    render(<CodesTable rows={[baseRow]} totalCount={60} pageSize={25} />)
    expect(screen.getByLabelText('Next page')).toBeInTheDocument()
    expect(screen.getByText('Showing 1–25 of 60 codes')).toBeInTheDocument()
  })

  it('hides pagination controls when all codes fit on one page', () => {
    render(<CodesTable rows={[baseRow]} totalCount={25} pageSize={25} />)
    expect(screen.queryByLabelText('Next page')).not.toBeInTheDocument()
  })

  it('reads the current page from the codesPage search param', () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('codesPage=2'))
    render(<CodesTable rows={[baseRow]} totalCount={60} pageSize={25} />)
    expect(screen.getByText('Showing 26–50 of 60 codes')).toBeInTheDocument()
  })
})

describe('CodesTable — UTC date columns', () => {
  it('labels Issued and Expires headers (UTC)', () => {
    render(<CodesTable rows={[baseRow]} totalCount={0} pageSize={25} />)
    expect(screen.getByRole('columnheader', { name: 'Issued (UTC)' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Expires (UTC)' })).toBeInTheDocument()
  })
})
