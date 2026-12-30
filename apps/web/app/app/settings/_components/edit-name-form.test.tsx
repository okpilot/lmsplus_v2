import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The connection probe asks the auth server; it is outside the system under test.
vi.mock('@/app/app/quiz/session/_utils/classify-failure', () => ({
  classifyFailure: async (thrown?: unknown) => (thrown instanceof TypeError ? 'offline' : 'server'),
  linkIsDown: async () => false,
}))

vi.mock('../actions', () => ({
  updateOwnIdentity: vi.fn(),
}))

import { updateOwnIdentity } from '../actions'
import { EditNameForm } from './edit-name-form'

describe('EditNameForm', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('renders the display name card heading', () => {
    render(<EditNameForm currentName="Alice Smith" />)
    expect(screen.getByText('Display Name')).toBeInTheDocument()
  })

  it('renders the name input pre-filled with the current name', () => {
    render(<EditNameForm currentName="Alice Smith" />)
    expect(screen.getByDisplayValue('Alice Smith')).toBeInTheDocument()
  })

  it('renders an empty input when currentName is null', () => {
    render(<EditNameForm currentName={null} />)
    const input = screen.getByLabelText(/full name/i)
    expect(input).toHaveValue('')
  })

  it('renders the save button', () => {
    render(<EditNameForm currentName="Alice Smith" />)
    expect(screen.getByRole('button', { name: /save/i })).toBeInTheDocument()
  })

  it('disables the save button and says that all is saved when the name is unchanged', () => {
    render(<EditNameForm currentName="Alice Smith" />)
    const button = screen.getByRole('button', { name: /save/i })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription('All changes saved')
  })

  it('enables the save button when the name is changed', async () => {
    const user = userEvent.setup()
    render(<EditNameForm currentName="Alice Smith" />)

    const input = screen.getByLabelText(/full name/i)
    await user.clear(input)
    await user.type(input, 'Bob Jones')

    expect(screen.getByRole('button', { name: /save/i })).not.toBeDisabled()
  })

  it('shows a validation error when the name is cleared before submitting', async () => {
    const user = userEvent.setup()
    render(<EditNameForm currentName="Alice Smith" />)

    const input = screen.getByLabelText(/full name/i)
    await user.clear(input)
    await user.type(input, ' ')
    await user.click(screen.getByRole('button', { name: /save/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Name is required')
    expect(updateOwnIdentity).not.toHaveBeenCalled()
  })

  it("saves the updated name and shows the server's time in the save line", async () => {
    const answer = { success: true as const, savedAt: Date.parse('2001-02-03T04:05:00Z') }
    vi.mocked(updateOwnIdentity).mockResolvedValue(answer)
    const user = userEvent.setup()
    render(<EditNameForm currentName="Alice Smith" />)

    const input = screen.getByLabelText(/full name/i)
    await user.clear(input)
    await user.type(input, 'New Name')
    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(updateOwnIdentity).toHaveBeenCalledWith({ fullName: 'New Name' })
    })
    expect(await screen.findByText('Saved 04:05 UTC')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled()
  })

  it('shows the returned error message when saving the name fails', async () => {
    vi.mocked(updateOwnIdentity).mockResolvedValue({ success: false, error: 'Update failed' })
    const user = userEvent.setup()
    render(<EditNameForm currentName="Alice Smith" />)

    const input = screen.getByLabelText(/full name/i)
    await user.clear(input)
    await user.type(input, 'New Name')
    await user.click(screen.getByRole('button', { name: /save/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Update failed')
  })

  it('shows a fallback error message when the save request fails unexpectedly', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(updateOwnIdentity).mockRejectedValue(new Error('Server error'))
    const user = userEvent.setup()
    render(<EditNameForm currentName="Alice Smith" />)

    const input = screen.getByLabelText(/full name/i)
    await user.clear(input)
    await user.type(input, 'New Name')
    await user.click(screen.getByRole('button', { name: /save/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your changes were not saved. Your text is still here. Try again.',
    )
    expect(input).toHaveValue('New Name')
    expect(screen.getByRole('status')).toHaveTextContent('Changes not saved')
  })

  it('can save the last saved name again after a save that failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(updateOwnIdentity)
      .mockRejectedValueOnce(new Error('Server error'))
      .mockResolvedValue({ success: true, savedAt: 0 })
    const user = userEvent.setup()
    render(<EditNameForm currentName="Alice Smith" />)
    const input = screen.getByLabelText(/full name/i)
    await user.clear(input)
    await user.type(input, 'New Name')
    await user.click(screen.getByRole('button', { name: /save/i }))
    await screen.findByRole('alert')

    await user.clear(input)
    await user.type(input, 'Alice Smith')
    const button = screen.getByRole('button', { name: /save/i })
    expect(button).toBeEnabled()
    await user.click(button)

    await waitFor(() =>
      expect(updateOwnIdentity).toHaveBeenLastCalledWith({ fullName: 'Alice Smith' }),
    )
  })

  it('offers a new sign-in when the sign-in has expired', async () => {
    vi.mocked(updateOwnIdentity).mockResolvedValue({
      success: false,
      error: 'Your sign-in has expired. Please sign in again.',
    })
    const user = userEvent.setup()
    render(<EditNameForm currentName="Alice Smith" />)
    await user.type(screen.getByLabelText(/full name/i), ' Jr')
    await user.click(screen.getByRole('button', { name: /save/i }))

    expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/')
  })

  it('renders the error as a danger field error', async () => {
    const user = userEvent.setup()
    render(<EditNameForm currentName="Alice Smith" />)
    const input = screen.getByLabelText(/full name/i)
    await user.clear(input)
    await user.type(input, ' ')
    await user.click(screen.getByRole('button', { name: /save/i }))

    const error = await screen.findByRole('alert')
    expect(error).toHaveAttribute('data-slot', 'field-error')
    expect(error).toHaveClass('text-danger')
  })
})
