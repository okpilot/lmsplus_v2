import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DeleteRecordButton } from './delete-record-button'

describe('DeleteRecordButton finalFocus', () => {
  it('moves focus to finalFocus after a confirmed delete closes the dialog', async () => {
    const user = userEvent.setup()
    const target = createRef<HTMLButtonElement>()
    render(
      <>
        <button type="button" ref={target}>
          Fallback target
        </button>
        <DeleteRecordButton
          label="Delete"
          title="Delete note?"
          description="The note is removed from the list for all staff."
          confirmLabel="Delete note"
          run={vi.fn().mockResolvedValue({ success: true })}
          finalFocus={target}
        />
      </>,
    )
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete note' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitFor(() => expect(target.current).toHaveFocus())
  })
})
