import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('../actions/start-internal-exam', () => ({ startInternalExam: vi.fn() }))
vi.mock('@/app/app/quiz/actions/get-active-practice-session', () => ({
  getActivePracticeSession: vi.fn(),
}))
vi.mock('@/app/app/quiz/actions/save-blocking-quiz', () => ({ saveBlockingQuizForLater: vi.fn() }))
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div data-testid="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

import type { AvailableInternalExam } from '../queries'
import { AvailableTab } from './available-tab'

const mk = (id: string, name: string): AvailableInternalExam => ({
  id,
  subjectId: `s-${id}`,
  subjectName: name,
  subjectShort: id.toUpperCase(),
  issuedAt: new Date().toISOString(),
  admitted: true,
  briefing: null,
  sitting: {
    id: 'sit-1',
    scheduledAt: '2026-11-29T09:00:00.000Z',
    mode: 'remote',
    status: 'open',
    permittedMaterials: null,
  },
})

describe('AvailableTab with the real CodeEntryModal', () => {
  it('opens B with an empty input after A was typed into and then removed', async () => {
    const a = mk('a', 'Air Law')
    const b = mk('b', 'Meteorology')
    const { rerender } = render(<AvailableTab rows={[a, b]} />)
    await userEvent.click(screen.getAllByTestId('start-button')[0] as HTMLElement)
    await userEvent.type(screen.getByTestId('code-input'), 'ABCD')
    expect(screen.getByTestId('code-input')).toHaveValue('ABCD')
    rerender(<AvailableTab rows={[b]} />)
    expect(screen.queryByTestId('code-input')).toBeNull()
    await userEvent.click(screen.getByTestId('start-button'))
    expect(screen.getByTestId('code-input')).toHaveValue('')
  })
})
