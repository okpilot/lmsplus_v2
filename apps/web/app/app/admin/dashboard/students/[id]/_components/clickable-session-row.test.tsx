import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const mockRouterPush = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockRouterPush }),
}))

// Minimal table wrappers so TableRow/TableCell render valid HTML in jsdom
vi.mock('@/components/ui/table', () => ({
  TableRow: ({ children, ...props }: React.HTMLAttributes<HTMLTableRowElement>) => (
    <tr {...props}>{children}</tr>
  ),
  TableCell: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <td className={className}>{children}</td>
  ),
}))

// ---- Subject under test ---------------------------------------------------

import { modeLabel } from '@/lib/constants/exam-modes'
import type { StudentSession } from '../../../types'
import { ClickableSessionRow } from './clickable-session-row'

// ---- Fixtures ---------------------------------------------------------------

function makeSession(overrides: Partial<StudentSession> = {}): StudentSession {
  return {
    sessionId: 'sess-42',
    subjectName: 'Meteorology',
    topicName: 'Clouds',
    mode: 'quick_quiz',
    scorePercentage: 75,
    totalQuestions: 20,
    correctCount: 15,
    answeredItems: 18,
    startedAt: '2026-03-12T10:00:00Z',
    endedAt: '2026-03-12T10:20:00Z',
    voidedAt: null,
    endReason: null,
    endActor: null,
    ...overrides,
  }
}

// ---- Tests -----------------------------------------------------------------

describe('ClickableSessionRow', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('navigates to the admin session report page when clicked', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession()} />
        </tbody>
      </table>,
    )
    const row = screen.getByRole('row')
    fireEvent.click(row)
    expect(mockRouterPush).toHaveBeenCalledWith('/app/admin/dashboard/sessions/sess-42')
  })

  it('navigates when Enter key is pressed on the row', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession()} />
        </tbody>
      </table>,
    )
    const row = screen.getByRole('row')
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(mockRouterPush).toHaveBeenCalledWith('/app/admin/dashboard/sessions/sess-42')
  })

  it('navigates when Space key is pressed on the row', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession()} />
        </tbody>
      </table>,
    )
    const row = screen.getByRole('row')
    fireEvent.keyDown(row, { key: ' ' })
    expect(mockRouterPush).toHaveBeenCalledWith('/app/admin/dashboard/sessions/sess-42')
  })

  it('does not navigate when an irrelevant key is pressed', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession()} />
        </tbody>
      </table>,
    )
    const row = screen.getByRole('row')
    fireEvent.keyDown(row, { key: 'Tab' })
    expect(mockRouterPush).not.toHaveBeenCalled()
  })

  it('displays score percentage with percent sign when present', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession({ scorePercentage: 80 })} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('80%')).toBeInTheDocument()
  })

  it('displays em dash when score percentage is null', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession({ scorePercentage: null })} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('\u2014')).toBeInTheDocument()
  })

  it('shows correct answers over the number of items actually answered', () => {
    // answeredItems (18) is deliberately distinct from both correctCount (15) and
    // totalQuestions (20) so this can't pass on a regression that uses either instead.
    render(
      <table>
        <tbody>
          <ClickableSessionRow
            session={makeSession({ correctCount: 15, totalQuestions: 20, answeredItems: 18 })}
          />
        </tbody>
      </table>,
    )
    expect(screen.getByText('15 / 18')).toBeInTheDocument()
  })

  it('displays an em dash instead of a fraction when nothing was answered', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession({ correctCount: 0, answeredItems: 0 })} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('displays em dash when subjectName is null', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession({ subjectName: null, topicName: null })} />
        </tbody>
      </table>,
    )
    // Two em dashes expected: one for subject, one for topic
    const emDashes = screen.getAllByText('\u2014')
    expect(emDashes.length).toBeGreaterThanOrEqual(2)
  })

  it('renders mode in a table cell', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession({ mode: 'timed_exam' })} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('timed_exam')).toBeInTheDocument()
  })

  it('shows the mode label for an internal_exam row, not the raw value', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession({ mode: 'internal_exam' })} />
        </tbody>
      </table>,
    )
    expect(screen.getByText(modeLabel('internal_exam'))).toBeInTheDocument()
    expect(screen.queryByText('internal_exam')).not.toBeInTheDocument()
    expect(screen.queryByText('Internal_exam')).not.toBeInTheDocument()
  })

  it('has tabIndex 0 for keyboard accessibility', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession()} />
        </tbody>
      </table>,
    )
    const row = screen.getByRole('row')
    expect(row).toHaveAttribute('tabIndex', '0')
  })
})

describe('ClickableSessionRow — date cell', () => {
  it('renders the date without a UTC label', () => {
    render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession({ startedAt: '2026-03-12T10:00:00Z' })} />
        </tbody>
      </table>,
    )
    const row = screen.getByRole('row')
    expect(row.textContent).toContain('12 Mar 2026')
    expect(row.textContent).not.toContain('UTC')
  })
})

describe('ClickableSessionRow — voided attempt', () => {
  function renderRow(overrides: Partial<StudentSession>) {
    return render(
      <table>
        <tbody>
          <ClickableSessionRow session={makeSession(overrides)} />
        </tbody>
      </table>,
    )
  }

  it('shows "Voided" in the score cell and no percent for a voided session', () => {
    renderRow({ voidedAt: '2026-03-12T10:20:00Z', scorePercentage: null, answeredItems: 0 })
    expect(screen.getByText('Voided')).toBeInTheDocument()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it('leaves a non-voided session score unchanged', () => {
    renderRow({ voidedAt: null, scorePercentage: 80 })
    expect(screen.getByText('80%')).toBeInTheDocument()
    expect(screen.queryByText('Voided')).toBeNull()
  })

  it('shows "Voided" and an em dash in Answered, not a fraction, for a voided session with answers', () => {
    renderRow({
      voidedAt: '2026-03-12T10:20:00Z',
      scorePercentage: null,
      correctCount: 0,
      totalQuestions: 20,
      answeredItems: 5,
    })
    expect(screen.getByText('Voided')).toBeInTheDocument()
    expect(screen.getAllByText('\u2014')).toHaveLength(1)
    expect(screen.queryByText(/\d+ \/ \d+/)).toBeNull()
  })

  it('shows the fraction for a non-voided session with answers', () => {
    renderRow({ voidedAt: null, correctCount: 3, answeredItems: 5 })
    expect(screen.getByText('3 / 5')).toBeInTheDocument()
  })
})
