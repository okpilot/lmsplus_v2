import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ start: vi.fn(), close: vi.fn() }))
vi.mock('../actions/start-sitting', () => ({ startSitting: m.start }))
vi.mock('../actions/close-sitting', () => ({ closeSitting: m.close }))

import { SittingActions } from './sitting-actions'

const SID = '00000000-0000-4000-a000-0000000000a1'
const CAPTION = 'Can start on its UTC day.'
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
const follows = (a: Node, b: Node) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
const describedBy = (button: HTMLElement) => {
  const id = button.getAttribute('aria-describedby')
  return id ? document.getElementById(id) : null
}

beforeEach(() => vi.resetAllMocks())

describe('SittingActions text placement', () => {
  it('Close: the button comes before the still-writing reason', () => {
    ui({ running: 3, started: 1 })
    const button = screen.getByRole('button', { name: 'Close sitting' })
    expect(follows(button, screen.getByText('3 students are still writing.'))).toBe(true)
  })

  it('Close: the button comes before the finished-exams reminder', () => {
    ui()
    const button = screen.getByRole('button', { name: 'Close sitting' })
    expect(follows(button, screen.getByText(REMINDER))).toBe(true)
  })

  it('Close: aria-describedby resolves to the still-writing reason', () => {
    ui({ running: 3, started: 1 })
    const target = describedBy(screen.getByRole('button', { name: 'Close sitting' }))
    expect(target).toHaveTextContent('3 students are still writing.')
  })

  it('Close: aria-describedby resolves to an element holding the reminder and the not-started line', () => {
    ui()
    const target = describedBy(screen.getByRole('button', { name: 'Close sitting' }))
    expect(target).toHaveTextContent(REMINDER)
    expect(target).toHaveTextContent('2 exams have not started.')
  })

  it('Close: no aria-describedby when there is no text', () => {
    ui({ started: 0 })
    const button = screen.getByRole('button', { name: 'Close sitting' })
    expect(button.getAttribute('aria-describedby')).toBeNull()
  })

  it('Start: aria-describedby resolves to the not-due caption', () => {
    ui({ status: 'scheduled', notDue: true })
    const target = describedBy(screen.getByRole('button', { name: 'Start sitting' }))
    expect(target).toHaveTextContent(CAPTION)
  })

  it('Start: no aria-describedby when there is no caption', () => {
    ui({ status: 'scheduled' })
    const button = screen.getByRole('button', { name: 'Start sitting' })
    expect(button.getAttribute('aria-describedby')).toBeNull()
  })
})
