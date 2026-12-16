import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ start: vi.fn(), close: vi.fn() }))
vi.mock('../actions/start-sitting', () => ({ startSitting: m.start }))
vi.mock('../actions/close-sitting', () => ({ closeSitting: m.close }))

import { SittingActions } from './sitting-actions'

const SID = '00000000-0000-4000-a000-0000000000a1'
const CAPTION = 'Can start on its UTC day.'
const CLOSE_TEXT =
  '2 exams have not started: they will be marked absent. 2 unstarted codes will be voided.'
const REMINDER = 'All started exams are finished. Close the sitting?'

type Props = Parameters<typeof SittingActions>[0]
function ui(over: Partial<Props> = {}) {
  return render(
    <SittingActions
      sittingId={SID}
      status="open"
      notDue={false}
      running={0}
      started={1}
      notStarted={2}
      unstartedCodes={2}
      {...over}
    />,
  )
}
const dialog = () => within(screen.getByRole('alertdialog'))

beforeEach(() => vi.resetAllMocks())

describe('SittingActions', () => {
  it('Start: enabled when scheduled and due; confirm calls startSitting({sittingId})', async () => {
    m.start.mockResolvedValue({ success: true })
    ui({ status: 'scheduled' })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Start sitting' }))
    expect(await screen.findByText('Start sitting?')).toBeInTheDocument()
    expect(m.start).not.toHaveBeenCalled()
    await user.click(dialog().getByRole('button', { name: 'Start sitting' }))
    await waitFor(() => expect(m.start).toHaveBeenCalledWith({ sittingId: SID }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('Start: Cancel closes the dialog without calling the action', async () => {
    ui({ status: 'scheduled' })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Start sitting' }))
    await user.click(await dialog().findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(m.start).not.toHaveBeenCalled()
  })

  it('scheduled and notDue: Start disabled with the caption and no Close button', () => {
    ui({ status: 'scheduled', notDue: true })
    expect(screen.getByRole('button', { name: 'Start sitting' })).toBeDisabled()
    expect(screen.getByText(CAPTION)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Close sitting' })).not.toBeInTheDocument()
  })

  it('scheduled and due: no caption', () => {
    ui({ status: 'scheduled' })
    expect(screen.queryByText(CAPTION)).not.toBeInTheDocument()
  })

  it('open: shows Close only; the dialog carries the counts text, Cancel and Close sitting', async () => {
    m.close.mockResolvedValue({ success: true })
    ui()
    expect(screen.queryByRole('button', { name: 'Start sitting' })).not.toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Close sitting' }))
    expect(await screen.findByText('Close sitting?')).toBeInTheDocument()
    expect(screen.getByText(CLOSE_TEXT)).toBeInTheDocument()
    expect(dialog().getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    await user.click(dialog().getByRole('button', { name: 'Close sitting' }))
    await waitFor(() => expect(m.close).toHaveBeenCalledWith({ sittingId: SID }))
  })

  it('open with running exams: Close is disabled with the reason and no reminder', () => {
    ui({ running: 3, started: 1 })
    expect(screen.getByRole('button', { name: 'Close sitting' })).toBeDisabled()
    expect(screen.getByText('3 students are still writing.')).toBeInTheDocument()
    expect(screen.queryByText(REMINDER)).not.toBeInTheDocument()
  })

  it('open with one running exam: singular reason', () => {
    ui({ running: 1 })
    expect(screen.getByText('1 student is still writing.')).toBeInTheDocument()
  })

  it('open, all started exams finished: shows the reminder, the unused codes and an enabled Close', () => {
    ui()
    expect(screen.getByText(REMINDER)).toBeInTheDocument()
    expect(screen.getByText('2 exams have not started.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close sitting' })).toBeEnabled()
    expect(screen.queryByText(/still writing/)).not.toBeInTheDocument()
  })

  it('reminder omits the not-started line at 0 not-started exams', () => {
    ui({ notStarted: 0 })
    expect(screen.getByText(REMINDER)).toBeInTheDocument()
    expect(screen.queryByText(/not started/)).not.toBeInTheDocument()
  })

  it('reminder uses the singular for one not-started exam', () => {
    ui({ notStarted: 1 })
    expect(screen.getByText('1 exam has not started.')).toBeInTheDocument()
  })

  it('reminder counts exams without a code, not codes', () => {
    ui({ notStarted: 3, unstartedCodes: 0 })
    expect(screen.getByText('3 exams have not started.')).toBeInTheDocument()
  })

  it('open, nobody started: no reminder, no reason, Close enabled', () => {
    ui({ started: 0 })
    expect(screen.queryByText(REMINDER)).not.toBeInTheDocument()
    expect(screen.queryByText(/still writing/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close sitting' })).toBeEnabled()
  })

  it('scheduled: no reminder and no reason', () => {
    ui({ status: 'scheduled', running: 2, started: 1 })
    expect(screen.queryByText(REMINDER)).not.toBeInTheDocument()
    expect(screen.queryByText(/still writing/)).not.toBeInTheDocument()
  })

  it('open: confirm button is busy and the dialog stays open while pending', async () => {
    m.close.mockReturnValue(new Promise(() => {}))
    ui()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Close sitting' }))
    await user.click(await dialog().findByRole('button', { name: 'Close sitting' }))
    await waitFor(() =>
      expect(dialog().getByRole('button', { name: 'Close sitting' })).toHaveAttribute(
        'aria-busy',
        'true',
      ),
    )
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it.each(['closed', 'cancelled'] as const)('%s: renders nothing', (status) => {
    const { container } = ui({ status, notDue: true })
    expect(container).toBeEmptyDOMElement()
  })

  it('failure keeps the dialog open with a role=alert message', async () => {
    m.close.mockResolvedValue({ success: false, error: 'This sitting is not open.' })
    ui()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Close sitting' }))
    await user.click(await dialog().findByRole('button', { name: 'Close sitting' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This sitting is not open.')
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('a rejected action shows the service error', async () => {
    m.start.mockRejectedValue(new Error('boom'))
    ui({ status: 'scheduled' })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Start sitting' }))
    await user.click(await dialog().findByRole('button', { name: 'Start sitting' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Service error. Please try again.')
  })

  it('re-opening after a failure shows no stale error', async () => {
    m.start.mockResolvedValue({ success: false, error: 'Nope' })
    ui({ status: 'scheduled' })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Start sitting' }))
    await user.click(await dialog().findByRole('button', { name: 'Start sitting' }))
    await screen.findByText('Nope')
    await user.click(dialog().getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Start sitting' }))
    await screen.findByRole('alertdialog')
    expect(screen.queryByText('Nope')).not.toBeInTheDocument()
  })
})
