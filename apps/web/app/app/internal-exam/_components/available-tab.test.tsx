import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./code-entry-modal', () => ({
  CodeEntryModal: ({
    open,
    onOpenChange,
  }: {
    open: boolean
    onOpenChange: (o: boolean) => void
  }) => (
    <button
      type="button"
      data-testid="code-entry-modal"
      data-open={open ? 'true' : 'false'}
      onClick={() => onOpenChange(false)}
    />
  ),
}))

import type { AvailableInternalExam } from '../queries'
import { AvailableTab } from './available-tab'

const ROW: AvailableInternalExam = {
  id: 'code-1',
  subjectId: 'subj-1',
  subjectName: 'Air Law',
  subjectShort: '010',
  expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
  issuedAt: new Date().toISOString(),
  admitted: true,
  sitting: null,
}

describe('AvailableTab', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('renders the empty state when there are no rows', () => {
    render(<AvailableTab rows={[]} />)
    expect(screen.getByTestId('available-empty')).toHaveTextContent(/no internal exams available/i)
  })

  it('renders the empty state with the shared empty part', () => {
    render(<AvailableTab rows={[]} />)
    expect(screen.getByTestId('available-empty')).toHaveAttribute('data-slot', 'empty')
  })

  it('renders the subject short and name in each row', () => {
    render(<AvailableTab rows={[ROW]} />)
    expect(screen.getByText(/010 — Air Law/)).toBeInTheDocument()
  })

  it('does not display the code value anywhere in the list', () => {
    const sneaky: AvailableInternalExam & { code?: string } = { ...ROW, code: 'SECRETXX' }
    render(<AvailableTab rows={[sneaky as AvailableInternalExam]} />)
    expect(screen.queryByText('SECRETXX')).toBeNull()
  })

  it('shows the absolute and relative expiry times', () => {
    render(<AvailableTab rows={[ROW]} />)
    // relative: "in N min" or "in N h"
    expect(screen.getByText(/in \d+/)).toBeInTheDocument()
    // absolute: includes "Expires"
    expect(screen.getByText(/Expires/)).toBeInTheDocument()
  })

  it('opens the code-entry modal when Start is clicked', async () => {
    render(<AvailableTab rows={[ROW]} />)
    expect(screen.queryByTestId('code-entry-modal')).toBeNull()
    await userEvent.click(screen.getByTestId('start-button'))
    expect(screen.getByTestId('code-entry-modal').getAttribute('data-open')).toBe('true')
  })

  describe('onDialogOpenChange', () => {
    it('reports false when the rows empty while the dialog is open', async () => {
      const onChange = vi.fn()
      const { rerender } = render(<AvailableTab rows={[ROW]} onDialogOpenChange={onChange} />)
      await userEvent.click(screen.getByTestId('start-button'))
      expect(onChange).toHaveBeenLastCalledWith(true)
      rerender(<AvailableTab rows={[]} onDialogOpenChange={onChange} />)
      expect(onChange).toHaveBeenLastCalledWith(false)
    })

    it('closes the modal and never reopens it when its row leaves and returns', async () => {
      const onChange = vi.fn()
      const other = { ...ROW, id: 'code-2' }
      const { rerender } = render(<AvailableTab rows={[ROW]} onDialogOpenChange={onChange} />)
      await userEvent.click(screen.getByTestId('start-button'))
      rerender(<AvailableTab rows={[other]} onDialogOpenChange={onChange} />)
      expect(onChange).toHaveBeenLastCalledWith(false)
      expect(screen.queryByTestId('code-entry-modal')).toBeNull()
      onChange.mockClear()
      rerender(<AvailableTab rows={[ROW, other]} onDialogOpenChange={onChange} />)
      expect(screen.queryByTestId('code-entry-modal')).toBeNull()
      expect(onChange).not.toHaveBeenCalledWith(true)
    })

    it('reports false when unmounted with the dialog open', async () => {
      const onChange = vi.fn()
      const { unmount } = render(<AvailableTab rows={[ROW]} onDialogOpenChange={onChange} />)
      await userEvent.click(screen.getByTestId('start-button'))
      onChange.mockClear()
      unmount()
      expect(onChange).toHaveBeenCalledWith(false)
    })
  })

  describe('onDialogOpenChange', () => {
    it('reports false when the rows empty while the dialog is open', async () => {
      const onChange = vi.fn()
      const { rerender } = render(<AvailableTab rows={[ROW]} onDialogOpenChange={onChange} />)
      await userEvent.click(screen.getByTestId('start-button'))
      expect(onChange).toHaveBeenLastCalledWith(true)
      rerender(<AvailableTab rows={[]} onDialogOpenChange={onChange} />)
      expect(onChange).toHaveBeenLastCalledWith(false)
    })

    it('closes the modal and never reopens it when its row leaves and returns', async () => {
      const onChange = vi.fn()
      const other = { ...ROW, id: 'code-2' }
      const { rerender } = render(<AvailableTab rows={[ROW]} onDialogOpenChange={onChange} />)
      await userEvent.click(screen.getByTestId('start-button'))
      rerender(<AvailableTab rows={[other]} onDialogOpenChange={onChange} />)
      expect(onChange).toHaveBeenLastCalledWith(false)
      expect(screen.getByTestId('code-entry-modal').getAttribute('data-open')).toBe('false')
      onChange.mockClear()
      rerender(<AvailableTab rows={[ROW, other]} onDialogOpenChange={onChange} />)
      expect(screen.getByTestId('code-entry-modal').getAttribute('data-open')).toBe('false')
      expect(onChange).not.toHaveBeenCalledWith(true)
    })

    it('reports false when unmounted with the dialog open', async () => {
      const onChange = vi.fn()
      const { unmount } = render(<AvailableTab rows={[ROW]} onDialogOpenChange={onChange} />)
      await userEvent.click(screen.getByTestId('start-button'))
      onChange.mockClear()
      unmount()
      expect(onChange).toHaveBeenCalledWith(false)
    })
  })

  describe('sitting rows', () => {
    const SITTING_ROW = (status: string, admitted = true): AvailableInternalExam => ({
      ...ROW,
      admitted,
      sitting: {
        id: 'sit-1',
        scheduledAt: '2026-05-01T09:30:00.000Z',
        mode: 'remote',
        status,
      } as AvailableInternalExam['sitting'],
    })

    it('shows the UTC date, time and mode caption', () => {
      render(<AvailableTab rows={[SITTING_ROW('scheduled')]} />)
      expect(screen.getByText(/1 May 2026.*09:30.*UTC.*Remote/)).toBeInTheDocument()
    })

    it('labels in-person mode', () => {
      const row = SITTING_ROW('open')
      render(
        <AvailableTab
          rows={[{ ...row, sitting: { ...row.sitting!, mode: 'in_person' } as never }]}
        />,
      )
      expect(screen.getByText(/In person/)).toBeInTheDocument()
    })

    it('disables Start with a reason hint while the sitting is not open', () => {
      render(<AvailableTab rows={[SITTING_ROW('scheduled')]} />)
      const start = screen.getByTestId('start-button')
      expect(start).toBeDisabled()
      const hint = screen.getByText('Opens when your invigilator starts the sitting.')
      expect(start.getAttribute('aria-describedby')).toBe(hint.id)
    })

    it('disables Start for a closed sitting as well', () => {
      render(<AvailableTab rows={[SITTING_ROW('closed')]} />)
      expect(screen.getByTestId('start-button')).toBeDisabled()
    })

    it('disables Start for a cancelled sitting', () => {
      render(<AvailableTab rows={[SITTING_ROW('cancelled')]} />)
      expect(screen.getByTestId('start-button')).toBeDisabled()
    })

    it('names no state for a closed sitting, which the RPC cannot return', () => {
      render(<AvailableTab rows={[SITTING_ROW('closed')]} />)
      expect(screen.getByText('Ask your invigilator about this sitting.')).toBeInTheDocument()
    })

    it('omits the date from the caption when scheduledAt is empty', () => {
      const row = SITTING_ROW('open')
      render(
        <AvailableTab
          rows={[{ ...row, sitting: { ...row.sitting!, scheduledAt: '' } as never }]}
        />,
      )
      expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument()
      expect(screen.getByText('Remote')).toBeInTheDocument()
    })

    it('enables Start with the open hint when the sitting is open', () => {
      render(<AvailableTab rows={[SITTING_ROW('open')]} />)
      expect(screen.getByTestId('start-button')).toBeEnabled()
      expect(screen.getByText('Works while the sitting is open.')).toBeInTheDocument()
    })

    it('disables Start with the waiting caption when the sitting is open and the student is not admitted', () => {
      render(<AvailableTab rows={[SITTING_ROW('open', false)]} />)
      const start = screen.getByTestId('start-button')
      expect(start).toBeDisabled()
      const hint = screen.getByText(
        'Waiting for your invigilator to admit you. This page updates by itself.',
      )
      expect(start.getAttribute('aria-describedby')).toBe(hint.id)
      expect(screen.queryByText('Works while the sitting is open.')).not.toBeInTheDocument()
    })

    it('shows a scheduled hint without the word reload and keeps Start disabled', () => {
      render(<AvailableTab rows={[SITTING_ROW('scheduled', true)]} />)
      expect(screen.getByTestId('start-button')).toBeDisabled()
      expect(screen.queryByText(/reload/)).not.toBeInTheDocument()
    })

    it('shows no caption for a legacy row even when admitted is false', () => {
      render(<AvailableTab rows={[{ ...ROW, admitted: false }]} />)
      expect(screen.getByTestId('start-button')).toBeEnabled()
      expect(screen.queryByText(/Waiting for your invigilator/)).not.toBeInTheDocument()
    })

    it('shows no Expires line on a sitting row', () => {
      render(<AvailableTab rows={[SITTING_ROW('open')]} />)
      expect(screen.getByTestId('start-button')).toBeInTheDocument()
      expect(screen.queryByText(/Expires/)).not.toBeInTheDocument()
    })

    it('keeps the legacy row with an Expires line and Start enabled', () => {
      render(<AvailableTab rows={[ROW]} />)
      expect(screen.getByText(/Expires/)).toBeInTheDocument()
      expect(screen.getByTestId('start-button')).toBeEnabled()
      expect(screen.queryByText(/invigilator starts/)).not.toBeInTheDocument()
    })
  })
})
