import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/ui/table', () => ({
  TableRow: ({ children, ...props }: React.HTMLAttributes<HTMLTableRowElement>) => (
    <tr {...props}>{children}</tr>
  ),
  TableCell: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <td className={className}>{children}</td>
  ),
}))

import type { StudentSession } from '../../../types'
import { ClickableSessionRow } from './clickable-session-row'

const session = (over: Record<string, unknown>) =>
  ({
    sessionId: 'sess-42',
    subjectName: 'Meteorology',
    topicName: 'Clouds',
    mode: 'internal_exam',
    scorePercentage: null,
    totalQuestions: 20,
    correctCount: 0,
    answeredItems: 0,
    startedAt: '2026-03-12T10:00:00Z',
    endedAt: '2026-03-12T10:20:00Z',
    voidedAt: '2026-03-12T10:10:00Z',
    endReason: null,
    endActor: null,
    ...over,
  }) as unknown as StudentSession

const renderRow = (over: Record<string, unknown>) =>
  render(
    <table>
      <tbody>
        <ClickableSessionRow session={session(over)} />
      </tbody>
    </table>,
  )

describe('ClickableSessionRow end reason (AC C1)', () => {
  it('shows "Ended by invigilator", never Voided, for an invigilator misconduct end', () => {
    renderRow({ endReason: 'misconduct', endActor: 'invigilator' })
    expect(screen.getByText('Ended by invigilator')).toBeInTheDocument()
    expect(screen.queryByText('Voided')).toBeNull()
  })

  it('shows "Ended by administrator", never Voided, for an admin misconduct end', () => {
    renderRow({ endReason: 'misconduct', endActor: 'admin' })
    expect(screen.getByText('Ended by administrator')).toBeInTheDocument()
    expect(screen.queryByText('Ended by invigilator')).toBeNull()
    expect(screen.queryByText('Voided')).toBeNull()
  })

  it('shows Voided for a technical end', () => {
    renderRow({ endReason: 'technical', endActor: 'admin' })
    expect(screen.getByText('Voided')).toBeInTheDocument()
  })

  it('shows Voided for a null end reason', () => {
    renderRow({ endReason: null })
    expect(screen.getByText('Voided')).toBeInTheDocument()
  })
})
