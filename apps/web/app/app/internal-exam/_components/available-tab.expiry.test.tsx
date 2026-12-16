import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./code-entry-modal', () => ({
  CodeEntryModal: ({ open, row }: { open: boolean; row: { id: string } | null }) => (
    <div
      data-testid="code-entry-modal"
      data-open={open ? 'true' : 'false'}
      data-row-id={row?.id ?? ''}
    />
  ),
}))

import type { AvailableInternalExam } from '../queries'
import { AvailableTab } from './available-tab'

const T0 = Date.UTC(2026, 11, 16, 10, 0, 0, 0)
const ROW: AvailableInternalExam = {
  id: 'code-1',
  subjectId: 'subj-1',
  subjectName: 'Air Law',
  subjectShort: '010',
  expiresAt: new Date(T0 + 5 * 60_000).toISOString(),
  issuedAt: new Date(T0).toISOString(),
  admitted: true,
  briefing: null,
  sitting: null,
}

describe('AvailableTab expiry', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(T0)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the code-entry modal open when its row expires, and disables the row Start', async () => {
    render(<AvailableTab rows={[ROW]} />)
    await userEvent.click(screen.getByTestId('start-button'))
    expect(screen.getByTestId('code-entry-modal')).toHaveAttribute('data-open', 'true')
    act(() => {
      vi.setSystemTime(T0 + 6 * 60_000)
      vi.advanceTimersByTime(10_000)
    })
    expect(screen.getByTestId('start-button')).toBeDisabled()
    expect(screen.getByTestId('code-entry-modal')).toHaveAttribute('data-open', 'true')
  })
})
