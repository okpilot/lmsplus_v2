import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ add: vi.fn(), edit: vi.fn(), del: vi.fn() }))
vi.mock('../actions/add-sitting-incident', () => ({ addSittingIncident: m.add }))
vi.mock('../actions/edit-sitting-incident', () => ({ editSittingIncident: m.edit }))
vi.mock('../actions/delete-sitting-incident', () => ({ deleteSittingIncident: m.del }))

import { IncidentLog } from './incident-log'
import { LogIncidentButton } from './log-incident-button'

const SITTING = 'sit-1'
const LABELS = ['Disturbance', 'Technical problem', 'Suspected misconduct', 'Other']
type User = ReturnType<typeof userEvent.setup>

beforeEach(() => vi.resetAllMocks())

async function openAdd(user: User) {
  render(<LogIncidentButton sittingId={SITTING} />)
  await user.click(screen.getByRole('button', { name: 'Log incident' }))
  return screen.findByRole('dialog')
}

const submitAdd = (dialog: HTMLElement) =>
  within(dialog).getByRole('button', { name: 'Log incident' })

async function fill(user: User, dialog: HTMLElement, label: string, text: string) {
  await user.click(within(dialog).getByRole('radio', { name: label }))
  await user.type(within(dialog).getByRole('textbox'), text)
}

describe('Incident dialog add mode (B8)', () => {
  it('is titled "Log incident" with the recorded-for-this-sitting description', async () => {
    const dialog = await openAdd(userEvent.setup())
    expect(dialog).toHaveTextContent('Recorded for this sitting. Visible to staff only.')
  })

  it('offers the four categories with none selected', async () => {
    const dialog = await openAdd(userEvent.setup())
    const radios = within(dialog).getAllByRole('radio')
    for (const label of LABELS) {
      expect(within(dialog).getByRole('radio', { name: label })).not.toBeChecked()
    }
    expect(radios).toHaveLength(4)
  })

  it('disables submit until a category and text are both given', async () => {
    const user = userEvent.setup()
    const dialog = await openAdd(user)
    expect(submitAdd(dialog)).toBeDisabled()
    await user.type(within(dialog).getByRole('textbox'), 'Something happened')
    expect(submitAdd(dialog)).toBeDisabled()
    await user.click(within(dialog).getByRole('radio', { name: 'Other' }))
    expect(submitAdd(dialog)).toBeEnabled()
    await user.clear(within(dialog).getByRole('textbox'))
    await user.type(within(dialog).getByRole('textbox'), '   ')
    expect(submitAdd(dialog)).toBeDisabled()
  })

  it('has a min-h-field-note textarea limited to 1000 chars, an n / 1000 hint and a sm:max-w-dialog-md dialog', async () => {
    const user = userEvent.setup()
    const dialog = await openAdd(user)
    const box = within(dialog).getByRole('textbox')
    expect(box.className).toContain('min-h-field-note')
    expect(box).toHaveAttribute('maxlength', '1000')
    expect(dialog.className).toContain('sm:max-w-dialog-md')
    expect(box).toHaveAccessibleName()
    await user.type(box, 'abc')
    expect(within(dialog).getByText('3 / 1000')).toBeInTheDocument()
  })

  it('calls addSittingIncident once with { sittingId, category, text } and closes on success', async () => {
    m.add.mockResolvedValue({ success: true })
    const user = userEvent.setup()
    const dialog = await openAdd(user)
    await fill(user, dialog, 'Technical problem', 'Laptop froze')
    await user.click(submitAdd(dialog))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(m.add).toHaveBeenCalledTimes(1)
    expect(m.add).toHaveBeenCalledWith({
      sittingId: SITTING,
      category: 'technical',
      text: 'Laptop froze',
    })
  })

  it('maps each radio to its category value', async () => {
    const expected: Record<string, string> = {
      Disturbance: 'disturbance',
      'Technical problem': 'technical',
      'Suspected misconduct': 'suspected_misconduct',
      Other: 'other',
    }
    for (const [label, category] of Object.entries(expected)) {
      m.add.mockReset()
      m.add.mockResolvedValue({ success: true })
      const user = userEvent.setup()
      const dialog = await openAdd(user)
      await fill(user, dialog, label, 'x')
      await user.click(submitAdd(dialog))
      await waitFor(() => expect(m.add).toHaveBeenCalledWith(expect.objectContaining({ category })))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      document.body.innerHTML = ''
    }
  })

  it('disables Cancel and submit while pending', async () => {
    m.add.mockReturnValue(new Promise(() => {}))
    const user = userEvent.setup()
    const dialog = await openAdd(user)
    await fill(user, dialog, 'Other', 'x')
    await user.click(submitAdd(dialog))
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled(),
    )
    expect(submitAdd(dialog)).toBeDisabled()
    expect(m.add).toHaveBeenCalledTimes(1)
  })

  it('dims every option label while pending', async () => {
    m.add.mockReturnValue(new Promise(() => {}))
    const user = userEvent.setup()
    const dialog = await openAdd(user)
    await fill(user, dialog, 'Other', 'x')
    await user.click(submitAdd(dialog))
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled(),
    )
    for (const r of within(dialog).getAllByRole('radio')) {
      const label = r.closest('label')
      expect(label).toHaveClass('has-data-disabled:cursor-not-allowed')
      expect(label?.lastElementChild).toHaveClass('peer-data-disabled:opacity-disabled')
      expect(r).toHaveAttribute('data-disabled')
      expect(r).toHaveClass('peer')
      expect(r.parentElement).toBe(label?.lastElementChild?.parentElement)
      expect(
        r.compareDocumentPosition(label?.lastElementChild as Element) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
  })

  it('shows failure copy in role="alert" and keeps the category and text', async () => {
    m.add.mockResolvedValue({ success: false, error: 'This sitting is not open.' })
    const user = userEvent.setup()
    const dialog = await openAdd(user)
    await fill(user, dialog, 'Disturbance', 'Noise')
    await user.click(submitAdd(dialog))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This sitting is not open.')
    expect(within(dialog).getByRole('textbox')).toHaveValue('Noise')
    expect(within(dialog).getByRole('radio', { name: 'Disturbance' })).toBeChecked()
  })

  it('shows the service error when the action rejects', async () => {
    m.add.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    const dialog = await openAdd(user)
    await fill(user, dialog, 'Other', 'x')
    await user.click(submitAdd(dialog))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Service error. Please try again.',
    )
  })

  it('resets category, text and error on Cancel', async () => {
    m.add.mockResolvedValue({ success: false, error: 'Invalid input' })
    const user = userEvent.setup()
    let dialog = await openAdd(user)
    await fill(user, dialog, 'Other', 'abc')
    await user.click(submitAdd(dialog))
    await within(dialog).findByRole('alert')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Log incident' }))
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('textbox')).toHaveValue('')
    expect(within(dialog).getByRole('radio', { name: 'Other' })).not.toBeChecked()
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
  })
})

const ROW = {
  id: 'i-1',
  category: 'technical' as const,
  text: 'Original text',
  authorId: 'u-1',
  authorName: 'Ann Instructor',
  createdAt: '2026-11-20T09:41:07Z',
  editedAt: null,
  editedByName: null,
}

async function openEdit(user: User) {
  render(
    <IncidentLog
      incidents={{ rows: [ROW], totalCount: 1 }}
      viewer={{ userId: 'u-1', role: 'instructor' }}
      sittingId={SITTING}
      status="open"
    />,
  )
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  return screen.findByRole('dialog')
}

const save = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Save changes' })

describe('Incident dialog edit mode (B25)', () => {
  it('is titled "Edit incident", with radios and text prefilled and submit disabled', async () => {
    const dialog = await openEdit(userEvent.setup())
    expect(dialog).toHaveTextContent('Edit incident')
    expect(dialog).toHaveTextContent('Saving replaces the current entry.')
    expect(within(dialog).getByRole('radio', { name: 'Technical problem' })).toBeChecked()
    expect(within(dialog).getByRole('radio', { name: 'Disturbance' })).not.toBeChecked()
    expect(within(dialog).getByRole('textbox')).toHaveValue('Original text')
    expect(save(dialog)).toBeDisabled()
  })

  it('enables submit on a category-only change or a text change, not on whitespace padding or empty', async () => {
    const user = userEvent.setup()
    const dialog = await openEdit(user)
    await user.click(within(dialog).getByRole('radio', { name: 'Other' }))
    expect(save(dialog)).toBeEnabled()
    await user.click(within(dialog).getByRole('radio', { name: 'Technical problem' }))
    expect(save(dialog)).toBeDisabled()
    const box = within(dialog).getByRole('textbox')
    await user.type(box, '  ')
    expect(save(dialog)).toBeDisabled()
    await user.type(box, '!')
    expect(save(dialog)).toBeEnabled()
    await user.clear(box)
    expect(save(dialog)).toBeDisabled()
  })

  it('calls editSittingIncident once with { incidentId, sittingId, category, text } and closes', async () => {
    m.edit.mockResolvedValue({ success: true })
    const user = userEvent.setup()
    const dialog = await openEdit(user)
    await user.click(within(dialog).getByRole('radio', { name: 'Suspected misconduct' }))
    await user.type(within(dialog).getByRole('textbox'), ' plus')
    await user.click(save(dialog))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(m.edit).toHaveBeenCalledTimes(1)
    expect(m.edit).toHaveBeenCalledWith({
      incidentId: 'i-1',
      sittingId: SITTING,
      category: 'suspected_misconduct',
      text: 'Original text plus',
    })
  })

  it('disables Cancel while pending and shows failure copy in role="alert" keeping the edit', async () => {
    m.edit.mockResolvedValueOnce({
      success: false,
      error: 'Only the author or an administrator can change this.',
    })
    const user = userEvent.setup()
    const dialog = await openEdit(user)
    await user.type(within(dialog).getByRole('textbox'), 'x')
    await user.click(save(dialog))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Only the author or an administrator can change this.',
    )
    expect(within(dialog).getByRole('textbox')).toHaveValue('Original textx')
    m.edit.mockReturnValue(new Promise(() => {}))
    await user.click(save(dialog))
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled(),
    )
    expect(save(dialog)).toBeDisabled()
  })

  it('resets category and text to the initial entry on close; same sizing as add', async () => {
    const user = userEvent.setup()
    let dialog = await openEdit(user)
    expect(dialog.className).toContain('sm:max-w-dialog-md')
    const box = within(dialog).getByRole('textbox')
    expect(box.className).toContain('min-h-field-note')
    expect(box).toHaveAttribute('maxlength', '1000')
    await user.click(within(dialog).getByRole('radio', { name: 'Other' }))
    await user.type(box, ' junk')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('textbox')).toHaveValue('Original text')
    expect(within(dialog).getByRole('radio', { name: 'Technical problem' })).toBeChecked()
  })
})
