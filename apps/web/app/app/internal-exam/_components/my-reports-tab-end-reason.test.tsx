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
  scorePercentage: null,
  passed: null,
  totalQuestions: 16,
  answeredCount: 15,
  attemptNumber: null,
  voidedAt: '2026-04-28T09:20:00.000Z',
  endReason: null,
  endActor: null,
} as unknown as InternalExamHistoryEntry

const renderRow = (over: Record<string, unknown>) =>
  render(<MyReportsTab rows={[{ ...baseRow, ...over } as InternalExamHistoryEntry]} />)

describe('MyReportsTab end reason (AC C1)', () => {
  it('shows "Ended by invigilator", never Voided, for an invigilator misconduct end', () => {
    renderRow({ endReason: 'misconduct', endActor: 'invigilator' })
    expect(screen.getByText('Ended by invigilator')).toBeInTheDocument()
    expect(screen.queryByText('Voided')).toBeNull()
    expect(screen.queryByText('Failed')).toBeNull()
  })

  it('shows "Ended by administrator", never Voided, for an admin misconduct end', () => {
    renderRow({ endReason: 'misconduct', endActor: 'admin' })
    expect(screen.getByText('Ended by administrator')).toBeInTheDocument()
    expect(screen.queryByText('Ended by invigilator')).toBeNull()
    expect(screen.queryByText('Voided')).toBeNull()
    expect(screen.queryByText('Failed')).toBeNull()
  })

  it('shows Voided for a technical end', () => {
    renderRow({ endReason: 'technical', endActor: 'admin' })
    expect(screen.getByText('Voided')).toBeInTheDocument()
    expect(screen.queryByText('Ended by invigilator')).toBeNull()
  })

  it('shows Voided for an admin void (null end reason)', () => {
    renderRow({ endReason: null })
    expect(screen.getByText('Voided')).toBeInTheDocument()
  })
})
