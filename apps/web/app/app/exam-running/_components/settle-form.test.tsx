import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SESSION_ID = '00000000-0000-4000-a000-0000000000a1'
const { mockSettle } = vi.hoisted(() => ({ mockSettle: vi.fn() }))

vi.mock('../actions/settle-overdue-internal-exam', () => ({
  settleOverdueInternalExam: mockSettle,
}))

import { SettleForm } from './settle-form'

describe('SettleForm', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('submits the session id when the student asks for the result', async () => {
    mockSettle.mockResolvedValue(null)
    render(<SettleForm sessionId={SESSION_ID} />)

    await userEvent.click(screen.getByRole('button', { name: 'Show my result' }))

    await waitFor(() => expect(mockSettle).toHaveBeenCalledTimes(1))
    const formData = mockSettle.mock.calls[0]?.[1] as FormData
    expect(formData.get('sessionId')).toBe(SESSION_ID)
  })

  it('shows the refusal message when the action fails', async () => {
    mockSettle.mockResolvedValue({ success: false, error: 'Your time is not over yet.' })
    render(<SettleForm sessionId={SESSION_ID} />)

    await userEvent.click(screen.getByRole('button', { name: 'Show my result' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Your time is not over yet.')
  })

  it('tells the student to contact the invigilator when the action fails', async () => {
    mockSettle.mockResolvedValue({ success: false, error: 'Something went wrong.' })
    render(<SettleForm sessionId={SESSION_ID} />)

    await userEvent.click(screen.getByRole('button', { name: 'Show my result' }))

    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument()
    expect(screen.getByText('If this does not work, contact your invigilator.')).toBeInTheDocument()
  })

  it('does not mention the invigilator before the student acts', () => {
    render(<SettleForm sessionId={SESSION_ID} />)

    expect(screen.queryByText(/contact your invigilator/)).toBeNull()
  })

  it('shows no alert before the student acts', () => {
    render(<SettleForm sessionId={SESSION_ID} />)

    expect(screen.queryByRole('alert')).toBeNull()
  })
})
