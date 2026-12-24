import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StudentRow } from '../types'
import { StudentFormDialog } from './student-form-dialog'

// ---- Mocks ------------------------------------------------------------------

vi.mock('../actions/create-student', () => ({ createStudent: vi.fn() }))
vi.mock('../actions/update-student', () => ({ updateStudent: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
// CreatedStudentPanel pulls in useSendLoginInstructions -> sendLoginInstructions ->
// login-instructions-recipient -> the admin (service-role) client, which throws when
// imported in a browser-like (jsdom) environment. This dialog only renders the panel;
// its own send behaviour is covered by created-student-panel.test.tsx.
vi.mock('../_hooks/use-send-login-instructions', () => ({
  useSendLoginInstructions: () => ({ isSending: false, handleSend: vi.fn() }),
}))

import { toast } from 'sonner'
import { createStudent } from '../actions/create-student'
import { updateStudent } from '../actions/update-student'

// ---- Fixtures -----------------------------------------------------------------

const STUDENT: StudentRow = {
  id: 'student-1',
  email: 'alice@example.com',
  full_name: 'Alice Example',
  role: 'student',
  organization_id: 'org-1',
  last_active_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  deleted_at: null,
  login_instructions_sent_at: null,
  temp_password_expires_at: null,
  date_of_birth: '1990-05-04',
  date_of_birth_confirmed_at: '2026-01-02T00:00:00.000Z',
  course_ids: [],
  group_ids: [],
}

async function fillCreateForm() {
  await userEvent.type(screen.getByLabelText('Email'), 'new@example.com')
  await userEvent.type(screen.getByLabelText('Full name'), 'New Student')
  fireEvent.change(screen.getByLabelText('Date of birth'), { target: { value: '1990-05-04' } })
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('StudentFormDialog — create', () => {
  it('shows the post-create panel instead of closing when createStudent succeeds', async () => {
    vi.mocked(createStudent).mockResolvedValue({ success: true, id: 'new-student-1' })
    const onOpenChange = vi.fn()

    render(<StudentFormDialog open={true} onOpenChange={onOpenChange} />)
    await fillCreateForm()
    await userEvent.click(screen.getByRole('button', { name: 'Create Student' }))

    await waitFor(() => {
      expect(screen.getByText('Student created.')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Send login instructions' })).toBeInTheDocument()
    // The dialog stays open — the panel replaces the form, onOpenChange(false) is not called.
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('ignores Escape while the post-create panel shows', async () => {
    vi.mocked(createStudent).mockResolvedValue({ success: true, id: 'new-student-1' })
    const onOpenChange = vi.fn()

    render(<StudentFormDialog open={true} onOpenChange={onOpenChange} />)
    await fillCreateForm()
    await userEvent.click(screen.getByRole('button', { name: 'Create Student' }))
    await waitFor(() => screen.getByText('Student created.'))

    await userEvent.keyboard('{Escape}')

    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(screen.getByText('Student created.')).toBeInTheDocument()
  })

  it('closes the dialog when Close is clicked on the post-create panel', async () => {
    vi.mocked(createStudent).mockResolvedValue({ success: true, id: 'new-student-1' })
    const onOpenChange = vi.fn()

    render(<StudentFormDialog open={true} onOpenChange={onOpenChange} />)
    await fillCreateForm()
    await userEvent.click(screen.getByRole('button', { name: 'Create Student' }))
    await waitFor(() => screen.getByText('Student created.'))

    // The dialog's own X is hidden while the panel shows, so only the panel's Close remains.
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('shows toast.error and stays on the form when createStudent fails', async () => {
    vi.mocked(createStudent).mockResolvedValue({ success: false, error: 'Invalid input' })

    render(<StudentFormDialog open={true} onOpenChange={vi.fn()} />)
    await fillCreateForm()
    await userEvent.click(screen.getByRole('button', { name: 'Create Student' }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Invalid input')
    })
    // toast.error fires inside the transition; the button reads "Saving…" until it commits.
    expect(await screen.findByRole('button', { name: 'Create Student' })).toBeInTheDocument()
    expect(screen.queryByText('Student created.')).not.toBeInTheDocument()
  })

  it('shows a generic error toast when createStudent throws', async () => {
    vi.mocked(createStudent).mockRejectedValue(new Error('network failure'))

    render(<StudentFormDialog open={true} onOpenChange={vi.fn()} />)
    await fillCreateForm()
    await userEvent.click(screen.getByRole('button', { name: 'Create Student' }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Service error. Please try again.')
    })
  })

  it('resets the post-create panel back to the form when reopened', async () => {
    vi.mocked(createStudent).mockResolvedValue({ success: true, id: 'new-student-1' })
    const { rerender } = render(<StudentFormDialog open={true} onOpenChange={vi.fn()} />)
    await fillCreateForm()
    await userEvent.click(screen.getByRole('button', { name: 'Create Student' }))
    await waitFor(() => screen.getByText('Student created.'))

    rerender(<StudentFormDialog open={false} onOpenChange={vi.fn()} />)
    rerender(<StudentFormDialog open={true} onOpenChange={vi.fn()} />)

    expect(screen.queryByText('Student created.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create Student' })).toBeInTheDocument()
  })
})

describe('StudentFormDialog — uncontrolled trigger', () => {
  it('opens again from its trigger after a create is closed', async () => {
    vi.mocked(createStudent).mockResolvedValue({ success: true, id: 'new-student-1' })
    render(<StudentFormDialog trigger={<button type="button">New Student</button>} />)

    await userEvent.click(screen.getByRole('button', { name: 'New Student' }))
    await fillCreateForm()
    await userEvent.click(screen.getByRole('button', { name: 'Create Student' }))
    await waitFor(() => screen.getByText('Student created.'))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByText('Student created.')).not.toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'New Student' }))

    expect(await screen.findByRole('button', { name: 'Create Student' })).toBeInTheDocument()
  })
})

describe('StudentFormDialog — edit', () => {
  it('shows toast.success and closes the dialog when updateStudent succeeds (no post-create panel)', async () => {
    vi.mocked(updateStudent).mockResolvedValue({ success: true })
    const onOpenChange = vi.fn()

    render(<StudentFormDialog student={STUDENT} open={true} onOpenChange={onOpenChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Student updated')
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(screen.queryByText('Student created.')).not.toBeInTheDocument()
  })

  it('shows toast.error and keeps the dialog open when updateStudent fails', async () => {
    vi.mocked(updateStudent).mockResolvedValue({ success: false, error: 'Invalid input' })
    const onOpenChange = vi.fn()

    render(<StudentFormDialog student={STUDENT} open={true} onOpenChange={onOpenChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Invalid input')
    })
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })
})

describe('StudentFormDialog — date of birth', () => {
  it('sends the edited date of a student', async () => {
    vi.mocked(updateStudent).mockResolvedValue({ success: true })
    render(<StudentFormDialog student={STUDENT} open={true} onOpenChange={vi.fn()} />)
    const field = screen.getByLabelText('Date of birth')
    expect(field).toHaveValue('1990-05-04')

    fireEvent.change(field, { target: { value: '1991-06-07' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() =>
      expect(updateStudent).toHaveBeenCalledWith(
        expect.objectContaining({ date_of_birth: '1991-06-07' }),
      ),
    )
  })

  it('sends no date when only the name of a student is changed', async () => {
    vi.mocked(updateStudent).mockResolvedValue({ success: true })
    render(<StudentFormDialog student={STUDENT} open={true} onOpenChange={vi.fn()} />)

    await userEvent.type(screen.getByLabelText('Full name'), ' Jr')
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(updateStudent).toHaveBeenCalled())
    const sent = vi.mocked(updateStudent).mock.calls[0]?.[0]
    expect(sent).toMatchObject({ id: 'student-1', full_name: 'Alice Example Jr' })
    expect(sent).not.toHaveProperty('date_of_birth', expect.anything())
  })

  it('does not send a date for a student after a date was typed for another one', async () => {
    vi.mocked(updateStudent).mockResolvedValue({ success: true })
    const other = { ...STUDENT, id: 'student-2', date_of_birth: '1985-02-03' }
    const { rerender } = render(
      <StudentFormDialog student={STUDENT} open={true} onOpenChange={vi.fn()} />,
    )
    fireEvent.change(screen.getByLabelText('Date of birth'), { target: { value: '1991-06-07' } })
    rerender(<StudentFormDialog student={STUDENT} open={false} onOpenChange={vi.fn()} />)
    rerender(<StudentFormDialog student={other} open={true} onOpenChange={vi.fn()} />)

    await userEvent.type(screen.getByLabelText('Full name'), ' Jr')
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(updateStudent).toHaveBeenCalled())
    const sent = vi.mocked(updateStudent).mock.calls[0]?.[0]
    expect(sent).toMatchObject({ id: 'student-2' })
    expect(sent).not.toHaveProperty('date_of_birth', expect.anything())
  })

  it('keeps the dialog open and says at the field that a date is not complete', async () => {
    vi.mocked(updateStudent).mockResolvedValue({ success: true })
    const onOpenChange = vi.fn()
    const student = { ...STUDENT, date_of_birth: null, date_of_birth_confirmed_at: null }
    const dialog = (open: boolean) => (
      <StudentFormDialog student={student} open={open} onOpenChange={onOpenChange} />
    )
    const text =
      'The date of birth is not complete. Fill in day, month and year, or clear the field.'
    const field = () => screen.getByLabelText('Date of birth')
    // jsdom cannot hold a part of a date; a browser then reports an empty value and bad input.
    const setIncomplete = (badInput: boolean) =>
      Object.defineProperty(field(), 'validity', { value: { badInput }, configurable: true })
    const save = () => userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    const { rerender } = render(dialog(true))

    setIncomplete(true)
    await save()

    expect(updateStudent).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(text)
    expect(field()).toHaveAccessibleDescription(expect.stringContaining(text))
    expect(field()).toHaveAttribute('aria-invalid', 'true')
    expect(field()).toHaveFocus()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()

    rerender(dialog(false))
    rerender(dialog(true))
    expect(screen.queryByText(text)).not.toBeInTheDocument()

    setIncomplete(true)
    await save()
    expect(screen.getByRole('alert')).toHaveTextContent(text)
    setIncomplete(false)
    fireEvent.change(field(), { target: { value: '1991-06-07' } })
    expect(screen.queryByText(text)).not.toBeInTheDocument()
    fireEvent.change(field(), { target: { value: '' } })

    setIncomplete(true)
    await save()
    expect(screen.getByRole('alert')).toHaveTextContent(text)
    expect(updateStudent).not.toHaveBeenCalled()
    // A cleared field changes no value: the next save takes the text away.
    setIncomplete(false)
    await save()

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(updateStudent).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(text)).not.toBeInTheDocument()
  })

  it('drops the incomplete-date text when the role changes', async () => {
    const student = { ...STUDENT, date_of_birth: null, date_of_birth_confirmed_at: null }
    render(<StudentFormDialog student={student} open onOpenChange={vi.fn()} />)
    Object.defineProperty(screen.getByLabelText('Date of birth'), 'validity', {
      value: { badInput: true },
      configurable: true,
    })
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(screen.getByRole('alert')).toHaveTextContent('The date of birth is not complete.')

    const pickRole = async (name: string) => {
      await userEvent.click(screen.getByRole('combobox', { name: 'Role' }))
      await userEvent.click(await screen.findByRole('option', { name }))
    }
    await pickRole('Instructor')
    await pickRole('Student')

    expect(screen.getByLabelText('Date of birth')).toBeInTheDocument()
    expect(screen.queryByText(/The date of birth is not complete\./)).not.toBeInTheDocument()
    expect(updateStudent).not.toHaveBeenCalled()
  })

  it('requires the date again when a date that was sent without an answer is emptied', async () => {
    vi.mocked(updateStudent).mockRejectedValue(new Error('answer lost'))
    const student = { ...STUDENT, date_of_birth: null, date_of_birth_confirmed_at: null }
    render(<StudentFormDialog student={student} open onOpenChange={vi.fn()} />)
    const field = () => screen.getByLabelText('Date of birth')
    const save = screen.getByRole('button', { name: 'Save Changes' })

    fireEvent.change(field(), { target: { value: '1991-06-07' } })
    await userEvent.click(save)
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    await waitFor(() => expect(save).toHaveTextContent('Save Changes'))
    fireEvent.change(field(), { target: { value: '' } })

    expect(save).toBeDisabled()
    expect(save).toHaveAccessibleDescription(/date of birth from 1 January 1900 to today/)
    expect(field()).toBeRequired()
  })

  it('shows no date field for an instructor', () => {
    render(
      <StudentFormDialog
        student={{ ...STUDENT, role: 'instructor' }}
        open={true}
        onOpenChange={vi.fn()}
      />,
    )
    expect(screen.queryByLabelText('Date of birth')).not.toBeInTheDocument()
  })
})

describe('StudentFormDialog — submit gating (#888)', () => {
  it('disables Create Student and says why until email, full name and date are filled', async () => {
    render(<StudentFormDialog open={true} onOpenChange={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Create Student' })
    expect(button).toBeDisabled()

    await userEvent.type(screen.getByLabelText('Email'), 'new@example.com')
    expect(button).toBeDisabled()

    await userEvent.type(screen.getByLabelText('Full name'), 'New Student')
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(/^Not available: fill in .*date of birth/)

    fireEvent.change(screen.getByLabelText('Date of birth'), { target: { value: '1990-05-04' } })
    expect(button).toBeEnabled()
    expect(screen.queryByText(/^Not available/)).not.toBeInTheDocument()
  })

  it('disables Save Changes when the full name is cleared and enables it with a name', async () => {
    render(<StudentFormDialog open={true} onOpenChange={vi.fn()} student={STUDENT} />)
    const button = screen.getByRole('button', { name: 'Save Changes' })
    expect(button).toBeEnabled()

    await userEvent.clear(screen.getByLabelText('Full name'))
    expect(button).toBeDisabled()

    await userEvent.type(screen.getByLabelText('Full name'), 'Alice B')
    expect(button).toBeEnabled()
  })

  it('shows the Saving… state while the create action is pending', async () => {
    vi.mocked(createStudent).mockReturnValue(new Promise(() => undefined))
    render(<StudentFormDialog open={true} onOpenChange={vi.fn()} />)
    await fillCreateForm()
    await userEvent.click(screen.getByRole('button', { name: 'Create Student' }))

    expect(await screen.findByText('Saving…')).toBeInTheDocument()
  })
})
