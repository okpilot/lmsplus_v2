import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ add: vi.fn(), edit: vi.fn(), del: vi.fn() }))
vi.mock('../actions/add-sitting-incident', () => ({ addSittingIncident: m.add }))
vi.mock('../actions/edit-sitting-incident', () => ({ editSittingIncident: m.edit }))
vi.mock('../actions/delete-sitting-incident', () => ({ deleteSittingIncident: m.del }))

import { IncidentLog } from './incident-log'

const ROW = {
  id: 'i-1',
  category: 'disturbance' as const,
  text: 'Noise in corridor',
  authorId: 'u-1',
  authorName: 'Ann Instructor',
  createdAt: '2026-11-20T09:41:07Z',
  editedAt: null,
  editedByName: null,
}

function setup() {
  render(
    <IncidentLog
      incidents={{ rows: [ROW], totalCount: 1 }}
      viewer={{ userId: 'u-1', role: 'instructor' }}
      sittingId="sit-1"
      status="open"
    />,
  )
  return userEvent.setup()
}

async function openConfirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  return screen.findByRole('alertdialog')
}

beforeEach(() => vi.resetAllMocks())

describe('IncidentLog delete (B26)', () => {
  it('opens a confirm dialog with the incident copy', async () => {
    const dialog = await openConfirm(setup())
    expect(dialog).toHaveTextContent('Delete incident?')
    expect(dialog).toHaveTextContent('The incident is removed from the list for all staff.')
    expect(within(dialog).getByRole('button', { name: 'Delete incident' })).toBeInTheDocument()
  })

  it('does not call the action on Cancel', async () => {
    const user = setup()
    const dialog = await openConfirm(user)
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(m.del).not.toHaveBeenCalled()
  })

  it('calls deleteSittingIncident once with { incidentId, sittingId } and closes on success', async () => {
    m.del.mockResolvedValue({ success: true })
    const user = setup()
    const dialog = await openConfirm(user)
    await user.click(within(dialog).getByRole('button', { name: 'Delete incident' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(m.del).toHaveBeenCalledTimes(1)
    expect(m.del).toHaveBeenCalledWith({ incidentId: 'i-1', sittingId: 'sit-1' })
  })

  it('shows the failure copy inside the dialog and keeps it open', async () => {
    m.del.mockResolvedValue({
      success: false,
      error: 'This incident no longer exists. Reload the page.',
    })
    const user = setup()
    const dialog = await openConfirm(user)
    await user.click(within(dialog).getByRole('button', { name: 'Delete incident' }))
    expect(
      await within(await screen.findByRole('alertdialog')).findByText(
        'This incident no longer exists. Reload the page.',
      ),
    ).toBeInTheDocument()
  })

  it('moves focus to the log section after a successful delete', async () => {
    m.del.mockResolvedValue({ success: true })
    const user = setup()
    const dialog = await openConfirm(user)
    await user.click(within(dialog).getByRole('button', { name: 'Delete incident' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    const section = screen.getByText('Incident log (1)').closest('[tabindex="-1"]')
    expect(section).not.toBeNull()
    await waitFor(() => expect(section).toHaveFocus())
  })
})
