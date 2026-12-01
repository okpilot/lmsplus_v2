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
  correctCount: 14,
  answeredItems: 18,
  scorePercentage: 87.5,
  passed: true,
  voidReason: null,
  voidedAt: null,
} as unknown as InternalExamAttemptRow

const renderRow = (over: Record<string, unknown>) =>
  render(
    <AttemptsTable
      rows={[{ ...baseRow, ...over } as InternalExamAttemptRow]}
      totalCount={0}
      pageSize={25}
    />,
  )

describe('AttemptsTable result cell voided', () => {
  it('shows Voided, not Failed or a score, when voidedAt is set', () => {
    renderRow({
      voidedAt: '2026-04-28T10:20:00.000Z',
      passed: null,
      scorePercentage: null,
      correctCount: 0,
      answeredItems: 0,
    })
    expect(screen.getByText('Voided')).toBeInTheDocument()
    expect(screen.queryByText('Failed')).toBeNull()
    expect(screen.queryByText('Passed')).toBeNull()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it('shows Passed when passed is true and not voided', () => {
    renderRow({})
    expect(screen.getByText('Passed')).toBeInTheDocument()
    expect(screen.queryByText('Voided')).toBeNull()
  })

  it('shows Failed when passed is false and not voided', () => {
    renderRow({ passed: false })
    expect(screen.getByText('Failed')).toBeInTheDocument()
    expect(screen.queryByText('Voided')).toBeNull()
  })

  it('shows a dash for a live row (endedAt null, voidedAt null, passed null)', () => {
    renderRow({ endedAt: null, passed: null, scorePercentage: null })
    expect(screen.queryByText('Voided')).toBeNull()
    expect(screen.queryByText('Passed')).toBeNull()
    expect(screen.queryByText('Failed')).toBeNull()
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  })
})
