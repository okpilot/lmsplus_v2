import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { InternalExamAttemptRow } from '../types'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/app/admin/internal-exams',
  useSearchParams: () => new URLSearchParams(),
}))

import { AttemptsTable } from './attempts-table'

const baseRow = {
  sessionId: 'sess-1',
  studentId: 'stu-1',
  studentName: 'Alice',
  studentEmail: 'alice@example.com',
  subjectId: 'subj-1',
  subjectName: 'Air Law',
  startedAt: '2026-04-28T10:00:00.000Z',
  endedAt: '2026-04-28T10:30:00.000Z',
  totalQuestions: 16,
  correctCount: 0,
  answeredItems: 0,
  scorePercentage: null,
  passed: null,
  voidReason: null,
  voidedAt: '2026-04-28T10:20:00.000Z',
  endReason: null,
  endActor: null,
} as unknown as InternalExamAttemptRow

const renderRow = (over: Record<string, unknown>) =>
  render(
    <AttemptsTable
      rows={[{ ...baseRow, ...over } as InternalExamAttemptRow]}
      totalCount={0}
      pageSize={25}
    />,
  )

describe('AttemptsTable end reason (AC C1)', () => {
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
