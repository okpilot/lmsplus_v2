import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DeleteRecordButton } from './delete-record-button'

type Result = { success: true } | { success: false; error: string }

function setup(run: () => Promise<Result>) {
  const user = userEvent.setup()
  render(
    <DeleteRecordButton
      label="Delete"
      title="Delete note?"
      description="The note is removed from the list for all staff."
      confirmLabel="Delete note"
      run={run}
    />,
  )
  return user
}

describe('DeleteRecordButton (A24)', () => {
  it('opens the confirm dialog with the given title, description and confirm label', async () => {
    const user = setup(vi.fn())
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Delete note?')
    expect(dialog).toHaveTextContent('The note is removed from the list for all staff.')
    expect(within(dialog).getByRole('button', { name: 'Delete note' })).toBeInTheDocument()
  })

  it('does not call run on Cancel and closes', async () => {
    const run = vi.fn()
    const user = setup(run)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(run).not.toHaveBeenCalled()
  })

  it('calls run once on confirm and closes on success', async () => {
    const run = vi.fn().mockResolvedValue({ success: true })
    const user = setup(run)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete note' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('keeps the dialog open while pending', async () => {
    const run = vi.fn().mockReturnValue(new Promise(() => {}))
    const user = setup(run)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete note' }))
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete note' }))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('shows the failure copy inside the dialog and keeps it open', async () => {
    const run = vi
      .fn()
      .mockResolvedValue({ success: false, error: 'This note no longer exists. Reload the page.' })
    const user = setup(run)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete note' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(
      await within(dialog).findByText('This note no longer exists. Reload the page.'),
    ).toBeInTheDocument()
  })

  it('shows the service error when run rejects', async () => {
    const run = vi.fn().mockRejectedValue(new Error('boom'))
    const user = setup(run)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete note' }))
    expect(await screen.findByText('Service error. Please try again.')).toBeInTheDocument()
  })

  it('clears a previous error when the dialog is cancelled and reopened', async () => {
    const run = vi.fn().mockResolvedValue({ success: false, error: 'Nope' })
    const user = setup(run)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete note' }))
    await screen.findByText('Nope')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await screen.findByRole('alertdialog')
    expect(screen.queryByText('Nope')).not.toBeInTheDocument()
  })
})
