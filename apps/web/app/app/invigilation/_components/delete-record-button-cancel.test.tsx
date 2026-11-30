import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DeleteRecordButton } from './delete-record-button'

function setup() {
  const user = userEvent.setup()
  const sibling = createRef<HTMLButtonElement>()
  const run = vi.fn().mockResolvedValue({ success: true })
  render(
    <>
      <button type="button" ref={sibling}>
        Sibling
      </button>
      <DeleteRecordButton
        label="Delete"
        title="Delete note?"
        description="The note is removed from the list for all staff."
        confirmLabel="Delete note"
        run={run}
        finalFocus={sibling}
      />
    </>,
  )
  return { user, sibling, run }
}

describe('DeleteRecordButton cancel focus', () => {
  it.each(['Cancel', 'Escape'])('returns focus to the trigger on %s', async (how) => {
    const { user, sibling, run } = setup()
    const trigger = screen.getByRole('button', { name: 'Delete' })
    await user.click(trigger)
    await screen.findByRole('alertdialog')
    if (how === 'Cancel') await user.click(screen.getByRole('button', { name: 'Cancel' }))
    else await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(sibling.current).not.toHaveFocus()
    expect(run).not.toHaveBeenCalled()
  })
})
