import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../actions/send-code-email', () => ({ sendInternalExamCodeEmail: vi.fn() }))
vi.mock('../actions/issue-sitting-codes', () => ({ issueSittingCodes: vi.fn() }))
vi.mock('../actions/remove-entries', () => ({ removeSittingEntries: vi.fn() }))
vi.mock('../actions/void-sitting-code', () => ({ voidSittingCode: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/app/admin/internal-exams/sittings/sit-1',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { SittingUiProvider } from '../_hooks/sitting-ui-context'
import type { RosterEntry } from '../types'
import { PersonExamItem } from './person-exam-item'

const entry = (over: Partial<RosterEntry> = {}): RosterEntry => ({
  entryId: 'e1',
  subjectId: 's1',
  subjectShort: 'FPM',
  subjectName: 'Flight Performance',
  courseId: 'c1',
  courseName: 'PPL',
  status: 'ready',
  endReason: null,
  endActor: null,
  endReasonText: null,
  attemptNumber: null,
  passed: null,
  score: null,
  codeId: 'k1',
  code: 'ABCD1234',
  codeExpiresAt: '2026-12-18T23:59:00Z',
  codeEmailedAt: null,
  voidReason: null,
  sessionId: null,
  sessionStartedAt: null,
  ...over,
})

function ui(over: Partial<RosterEntry>) {
  return render(
    <SittingUiProvider>
      <PersonExamItem
        sittingId="sit-1"
        personName="Ann Student"
        deactivated={false}
        entry={entry(over)}
        editable
        sharedExpiry
      />
    </SittingUiProvider>,
  )
}

describe('PersonExamItem sent line', () => {
  it('shows the code and "Sent 30/11/2026, 14:05 UTC" after it when the code was emailed', () => {
    ui({ codeEmailedAt: '2026-11-30T14:05:00Z' })
    const code = screen.getByText('ABCD1234')
    const sent = screen.getByText(/^Sent /)
    expect(sent).toHaveTextContent(/^Sent 30\/11\/2026, 14:05 UTC$/)
    expect(code.compareDocumentPosition(sent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows no sent line when the code has not been emailed', () => {
    ui({ codeEmailedAt: null })
    expect(screen.getByText('ABCD1234')).toBeInTheDocument()
    expect(screen.queryByText(/^Sent /)).not.toBeInTheDocument()
  })

  it.each(['expired', 'voided', 'no_code'] as const)(
    'shows no sent line when the code is hidden (%s) even with codeEmailedAt set',
    (status) => {
      ui({ status, codeEmailedAt: '2026-11-30T14:05:00Z' })
      expect(screen.queryByText('ABCD1234')).not.toBeInTheDocument()
      expect(screen.queryByText(/^Sent /)).not.toBeInTheDocument()
    },
  )
})

describe('PersonExamItem view-attempt row link', () => {
  const REPORT = '/app/admin/internal-exams/report?session=sess-1&sitting=sit-1'

  it('shows no code, sent line or copy button on a finished row, and links to the attempt report', () => {
    ui({
      status: 'finished',
      code: 'USED1234',
      sessionId: 'sess-1',
      codeEmailedAt: '2026-11-30T14:05:00Z',
      attemptNumber: 1,
      passed: true,
      score: 84,
    })
    expect(screen.queryByText('USED1234')).not.toBeInTheDocument()
    expect(screen.queryByText(/^Sent /)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Copy code for/i })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /View attempt/i })).toHaveAttribute('href', REPORT)
  })

  it('links a voided_attempt row with a session to the attempt report', () => {
    ui({ status: 'voided_attempt', sessionId: 'sess-1' })
    expect(screen.getByRole('link', { name: /View attempt/i })).toHaveAttribute('href', REPORT)
  })

  it('renders no link on a finished row without a session', () => {
    ui({ status: 'finished', sessionId: null })
    expect(screen.queryByRole('link', { name: /View attempt/i })).not.toBeInTheDocument()
  })

  it('renders no view-attempt link on a ready row and still shows its code', () => {
    ui({ status: 'ready' })
    expect(screen.queryByRole('link', { name: /View attempt/i })).not.toBeInTheDocument()
    expect(screen.getByText('ABCD1234')).toBeInTheDocument()
  })
})

describe('PersonExamItem end reason line (#1778)', () => {
  it('shows "End reason: Misconduct — <text>" under the status for an ended attempt', () => {
    ui({
      status: 'voided_attempt',
      endReason: 'misconduct',
      endActor: 'invigilator',
      endReasonText: 'Phone on desk',
    })
    expect(screen.getByText('End reason: Misconduct — Phone on desk')).toBeInTheDocument()
  })

  it('names the technical kind', () => {
    ui({
      status: 'voided_attempt',
      endReason: 'technical',
      endActor: 'admin',
      endReasonText: 'Power cut',
    })
    expect(screen.getByText('End reason: Technical or medical — Power cut')).toBeInTheDocument()
  })

  it('shows no end reason line when endReason is null', () => {
    ui({ endReason: null, endReasonText: null })
    expect(screen.queryByText(/^End reason:/)).not.toBeInTheDocument()
  })
})
