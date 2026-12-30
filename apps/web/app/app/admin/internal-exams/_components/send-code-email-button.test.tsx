import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const mockToastSuccess = vi.hoisted(() => vi.fn())
const mockToastError = vi.hoisted(() => vi.fn())
const mockSendEmail = vi.hoisted(() => vi.fn())

vi.mock('sonner', () => ({
  toast: { success: mockToastSuccess, error: mockToastError },
}))

vi.mock('../actions/send-code-email', () => ({
  sendInternalExamCodeEmail: mockSendEmail,
}))

// ---- Subject under test ---------------------------------------------------

import { SendCodeEmailButton } from './send-code-email-button'

// ---- Fixtures -------------------------------------------------------------

const CODE_ID = 'code-abc-001'
const SENT_ISO = '2026-04-28T10:30:00.000Z'

// ---- Tests ----------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('SendCodeEmailButton', () => {
  it('renders "Send email" label and no sent indicator when emailedAt is null', () => {
    render(<SendCodeEmailButton codeId={CODE_ID} emailedAt={null} />)

    expect(screen.getByRole('button', { name: /send email/i })).toBeInTheDocument()
    expect(screen.queryByText(/sent/i)).not.toBeInTheDocument()
  })

  it('renders "Resend" label and sent indicator when emailedAt is non-null on mount', () => {
    render(<SendCodeEmailButton codeId={CODE_ID} emailedAt={SENT_ISO} />)

    expect(screen.getByRole('button', { name: /resend/i })).toBeInTheDocument()
    expect(screen.getByText('Sent 28/04/2026, 10:30 UTC')).toBeInTheDocument()
  })

  it('shows the server\'s sent time, a success toast and "Resend" after a successful send', async () => {
    // The browser's clock is one day ahead of the server's time of the send.
    vi.useFakeTimers({ now: new Date('2026-04-29T10:30:00Z'), toFake: ['Date'] })
    mockSendEmail.mockResolvedValue({ success: true, emailedAt: SENT_ISO })
    render(<SendCodeEmailButton codeId={CODE_ID} emailedAt={null} />)

    fireEvent.click(screen.getByRole('button', { name: /send email/i }))

    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Code emailed to student'))
    expect(mockSendEmail).toHaveBeenCalledWith({ codeId: CODE_ID })
    expect(await screen.findByRole('button', { name: /resend/i })).toBeInTheDocument()
    expect(screen.getByText('Sent 28/04/2026, 10:30 UTC')).toBeInTheDocument()
  })

  it('shows the server-recorded sent time after the row refreshes', async () => {
    mockSendEmail.mockResolvedValue({ success: true, emailedAt: '2026-04-27T08:15:00.000Z' })
    const { rerender } = render(<SendCodeEmailButton codeId={CODE_ID} emailedAt={null} />)

    fireEvent.click(screen.getByRole('button', { name: /send email/i }))
    await screen.findByRole('button', { name: /resend/i })

    // Regression guard: a refresh carrying a fresh server timestamp must replace the
    // optimistic estimate (seeding state from the prop once would freeze the old value).
    rerender(<SendCodeEmailButton codeId={CODE_ID} emailedAt={SENT_ISO} />)

    expect(screen.getByText('Sent 28/04/2026, 10:30 UTC')).toBeInTheDocument()
  })

  it('shows the returned error and keeps the code unsent when sending fails', async () => {
    mockSendEmail.mockResolvedValue({ success: false, error: 'Code is no longer active' })
    render(<SendCodeEmailButton codeId={CODE_ID} emailedAt={null} />)

    fireEvent.click(screen.getByRole('button', { name: /send email/i }))
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Code is no longer active'))

    expect(screen.queryByText(/^Sent /)).not.toBeInTheDocument()
  })

  it('does not send when disabled (non-active code)', () => {
    render(<SendCodeEmailButton codeId={CODE_ID} emailedAt={null} disabled />)

    const button = screen.getByRole('button', { name: /send email/i }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(mockSendEmail).not.toHaveBeenCalled()
  })

  it('shows a generic error and keeps the code unsent on an unexpected failure', async () => {
    mockSendEmail.mockRejectedValue(new Error('network failure'))
    render(<SendCodeEmailButton codeId={CODE_ID} emailedAt={null} />)

    fireEvent.click(screen.getByRole('button', { name: /send email/i }))
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Failed to send email'))

    expect(screen.queryByText(/^Sent /)).not.toBeInTheDocument()
  })
})
