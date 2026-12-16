import { act, render, screen } from '@testing-library/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AvailableInternalExam } from '../queries'
import { AvailableRow } from './available-row'

const T0 = Date.UTC(2026, 11, 16, 10, 0, 0, 0)
const EXPIRES = new Date(T0 + 5 * 60_000).toISOString()

const LEGACY: AvailableInternalExam = {
  id: 'code-1',
  subjectId: 'subj-1',
  subjectName: 'Air Law',
  subjectShort: '010',
  expiresAt: EXPIRES,
  issuedAt: new Date(T0).toISOString(),
  admitted: true,
  briefing: null,
  sitting: null,
}

const SITTING = (expiresAt: string): AvailableInternalExam => ({
  ...LEGACY,
  expiresAt,
  sitting: {
    id: 'sit-1',
    scheduledAt: '2026-12-16T09:30:00.000Z',
    mode: 'remote',
    status: 'open',
    permittedMaterials: null,
  } as AvailableInternalExam['sitting'],
})

const row = (r: AvailableInternalExam, onStart = vi.fn()) => (
  <AvailableRow row={r} onStart={onStart} />
)

describe('AvailableRow expiry clock', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(T0)
  })
  afterEach(() => {
    document.body.replaceChildren()
    vi.useRealTimers()
  })

  it('server render shows the absolute expiry and no relative text', () => {
    const html = renderToString(row(LEGACY))
    expect(html).toContain('Expires')
    expect(html).not.toMatch(/in \d+ (min|h|d)/)
    expect(html).not.toContain('expired')
  })

  it('hydrates the server markup without an error when the client clock is a minute later', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const html = renderToString(row(LEGACY))
    vi.setSystemTime(T0 + 60_000)
    const container = document.createElement('div')
    container.innerHTML = html
    document.body.appendChild(container)
    const recoverable = vi.fn()
    await act(async () => {
      hydrateRoot(container, row(LEGACY), { onRecoverableError: recoverable })
    })
    expect(recoverable).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    expect(container.textContent).toMatch(/in 4 min/)
  })

  it('shows the relative expiry after mount', () => {
    render(row(LEGACY))
    expect(screen.getByText(/in 5 min/)).toBeInTheDocument()
  })

  it('shows expired and disables Start when the code expires while the page is open', () => {
    render(row(LEGACY))
    expect(screen.getByTestId('start-button')).toBeEnabled()
    act(() => {
      vi.setSystemTime(T0 + 5 * 60_000 + 1)
      vi.advanceTimersByTime(10_000)
    })
    expect(screen.getByText(/\(expired\)/)).toBeInTheDocument()
    expect(screen.getByTestId('start-button')).toBeDisabled()
  })

  it('points the disabled Start at the expiry caption', () => {
    render(row(LEGACY))
    act(() => {
      vi.setSystemTime(T0 + 6 * 60_000)
      vi.advanceTimersByTime(10_000)
    })
    const describedBy = screen.getByTestId('start-button').getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy ?? '')).toHaveTextContent(/expired/)
  })

  it('disables Start at the exact expiry instant', () => {
    vi.setSystemTime(T0 + 5 * 60_000)
    render(row(LEGACY))
    expect(screen.getByTestId('start-button')).toBeDisabled()
  })

  it('keeps Start enabled 1 ms before expiry and disables it only once the clock passes expiry', () => {
    vi.setSystemTime(T0 + 5 * 60_000 - 1)
    render(row(LEGACY))
    expect(screen.getByTestId('start-button')).toBeEnabled()
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(screen.getByTestId('start-button')).toBeDisabled()
  })

  it('keeps Start enabled and shows no relative text for an unparseable expiry', () => {
    render(row({ ...LEGACY, expiresAt: 'not a date' }))
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(screen.getByTestId('start-button')).toBeEnabled()
    expect(screen.getByText(/Expires not a date/).textContent).not.toMatch(/\(/)
  })

  it('calls onStart with the row when an unexpired legacy Start is clicked', () => {
    const onStart = vi.fn()
    render(row(LEGACY, onStart))
    screen.getByTestId('start-button').click()
    expect(onStart).toHaveBeenCalledWith(LEGACY)
  })

  it('keeps Start enabled on a sitting row whatever its expiresAt says', () => {
    render(row(SITTING(new Date(T0 - 3_600_000).toISOString())))
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(screen.getByTestId('start-button')).toBeEnabled()
    expect(screen.queryByText(/expired/)).toBeNull()
  })

  it('runs no timer for a sitting row', () => {
    render(row(SITTING(EXPIRES)))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('removes the legacy row timer on unmount', () => {
    const { unmount } = render(row(LEGACY))
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
