import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

import type { InternalExamHistoryEntry } from '../queries'
import { MyReportsTab } from './my-reports-tab'

const baseRow = {
  id: 'sess-1',
  subjectId: 'subj-1',
  subjectName: 'Air Law',
  subjectShort: '010',
  startedAt: '2026-04-28T09:00:00.000Z',
  endedAt: '2026-04-28T09:30:00.000Z',
  scorePercentage: 87.5,
  passed: true,
  totalQuestions: 16,
  answeredCount: 15,
  attemptNumber: 2,
  voidedAt: null,
} as unknown as InternalExamHistoryEntry

const renderRow = (over: Record<string, unknown>) =>
  render(<MyReportsTab rows={[{ ...baseRow, ...over } as InternalExamHistoryEntry]} />)

describe('MyReportsTab voided', () => {
  it('shows Voided, not Failed or a score, when voidedAt is set', () => {
    renderRow({ voidedAt: '2026-04-28T09:20:00.000Z', passed: null, scorePercentage: null })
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

  it('shows a dash and no status for a live row (endedAt null, voidedAt null, passed null)', () => {
    renderRow({ endedAt: null, passed: null, scorePercentage: null })
    expect(screen.queryByText('Voided')).toBeNull()
    expect(screen.queryByText('Passed')).toBeNull()
    expect(screen.queryByText('Failed')).toBeNull()
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  })
})
