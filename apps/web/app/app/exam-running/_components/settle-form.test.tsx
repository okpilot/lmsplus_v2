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

  it('shows the failure in one caution alert with a hidden icon', async () => {
    mockSettle.mockResolvedValue({ success: false, error: 'Your time is not over yet.' })
    render(<SettleForm sessionId={SESSION_ID} />)

    await userEvent.click(screen.getByRole('button', { name: 'Show my result' }))

    const alert = await screen.findByRole('alert')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(alert).toHaveTextContent('Your time is not over yet.')
    expect(alert).toHaveAttribute('data-tone', 'caution')
    expect(alert.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('names the invigilator once when the action fails', async () => {
    mockSettle.mockResolvedValue({
      success: false,
      error: 'Your exam cannot be closed here. Contact your invigilator.',
    })
    render(<SettleForm sessionId={SESSION_ID} />)

    await userEvent.click(screen.getByRole('button', { name: 'Show my result' }))

    await screen.findByRole('alert')
    expect(screen.getAllByText(/invigilator/)).toHaveLength(1)
  })

  it('shows a disabled busy button while the result opens and restores it after a failure', async () => {
    let resolve: (value: unknown) => void = () => {}
    mockSettle.mockReturnValue(
      new Promise((r) => {
        resolve = r
      }),
    )
    render(<SettleForm sessionId={SESSION_ID} />)

    await userEvent.click(screen.getByRole('button', { name: 'Show my result' }))

    const busy = await screen.findByRole('button', { name: 'Opening your result…' })
    expect(busy).toBeDisabled()

    resolve({ success: false, error: 'Your time is not over yet.' })

    const again = await screen.findByRole('button', { name: 'Show my result' })
    expect(again).toBeEnabled()
  })

  it('does not mention the invigilator before the student acts', () => {
    render(<SettleForm sessionId={SESSION_ID} />)

    expect(screen.queryByText(/contact your invigilator/i)).toBeNull()
  })

  it('shows no alert before the student acts', () => {
    render(<SettleForm sessionId={SESSION_ID} />)

    expect(screen.queryByRole('alert')).toBeNull()
  })
})
