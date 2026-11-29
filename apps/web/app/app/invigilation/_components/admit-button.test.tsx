import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAdmit = vi.hoisted(() => vi.fn())
vi.mock('../actions/admit-entry', () => ({ admitEntry: mockAdmit }))

import { AdmitButton } from './admit-button'

const SID = '00000000-0000-4000-a000-0000000000a1'
const EID = '00000000-0000-4000-a000-0000000000b2'

function ui(over: Partial<Parameters<typeof AdmitButton>[0]> = {}) {
  const onError = vi.fn()
  render(
    <AdmitButton
      entryId={EID}
      sittingId={SID}
      name="Bea Candidate"
      subjectShort="MET"
      mode="in_person"
      onError={onError}
      {...over}
    />,
  )
  return onError
}

beforeEach(() => vi.resetAllMocks())

describe('AdmitButton', () => {
  it.each([
    ['in_person', 'ID checked — admit'],
    ['remote', 'ID and room checked — admit'],
  ] as const)(
    'shows the %s label and an accessible name with the candidate and subject',
    (mode, label) => {
      ui({ mode })
      const btn = screen.getByRole('button', { name: `${label}: Bea Candidate (MET)` })
      expect(btn).toHaveTextContent(label)
      expect(btn.className).toContain('whitespace-normal')
    },
  )

  it('click calls admitEntry once with { entryId, sittingId } and clears the error', async () => {
    mockAdmit.mockResolvedValue({ success: true })
    const onError = ui()
    await userEvent.setup().click(screen.getByRole('button'))
    await waitFor(() => expect(onError).toHaveBeenCalledWith(null))
    expect(mockAdmit).toHaveBeenCalledTimes(1)
    expect(mockAdmit).toHaveBeenCalledWith({ entryId: EID, sittingId: SID })
  })

  it('is disabled while the call is pending', async () => {
    let release: (v: { success: true }) => void = () => {}
    mockAdmit.mockReturnValue(new Promise((r) => (release = r)))
    ui()
    await userEvent.setup().click(screen.getByRole('button'))
    await waitFor(() => expect(screen.getByRole('button')).toBeDisabled())
    release({ success: true })
    await waitFor(() => expect(screen.getByRole('button')).toBeEnabled())
  })

  it('passes a failure message to onError', async () => {
    mockAdmit.mockResolvedValue({ success: false, error: 'This sitting is not open.' })
    const onError = ui()
    await userEvent.setup().click(screen.getByRole('button'))
    await waitFor(() => expect(onError).toHaveBeenCalledWith('This sitting is not open.'))
  })

  it('shows the service error when admitEntry rejects', async () => {
    mockAdmit.mockRejectedValue(new Error('boom'))
    const onError = ui()
    await userEvent.setup().click(screen.getByRole('button'))
    await waitFor(() => expect(onError).toHaveBeenCalledWith('Service error. Please try again.'))
  })
})
