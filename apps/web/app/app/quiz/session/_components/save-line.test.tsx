import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { _resetConnectionState, setConnectionStatus } from '../_utils/connection-state'
import { SaveLine, STALL_ESCAPE_MS } from './save-line'

const reload = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  reload.mockReset()
  vi.stubGlobal('location', { ...window.location, reload })
  _resetConnectionState()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('SaveLine', () => {
  it('keeps one status region through an outage, empty while the problem shows', () => {
    const line = (unsaved: number) => (
      <SaveLine
        s={{ isExam: false, answerSaves: { unsaved, refusedNumbers: [], hasAnswers: true } }}
      />
    )
    const { rerender } = render(line(0))
    const region = screen.getByRole('status')

    act(() => setConnectionStatus('offline'))
    rerender(line(1))
    expect(screen.getByRole('alert')).toHaveTextContent('No internet.')
    expect(screen.getByRole('status')).toBe(region)
    expect(region.textContent).toBe('')

    act(() => setConnectionStatus('ok'))
    rerender(
      <SaveLine
        s={{ isExam: false, answerSaves: { unsaved: 0, refusedNumbers: [], hasAnswers: true } }}
      />,
    )
    expect(screen.getByRole('status')).toBe(region)
    expect(region).toHaveTextContent('All answers saved')
  })

  it('offers no reload without internet, however long it lasts', () => {
    render(
      <SaveLine
        s={{ isExam: false, answerSaves: { unsaved: 1, refusedNumbers: [], hasAnswers: true } }}
      />,
    )
    act(() => setConnectionStatus('offline'))
    act(() => vi.advanceTimersByTime(STALL_ESCAPE_MS * 2))

    expect(screen.getByRole('alert')).toHaveTextContent('No internet.')
    expect(screen.queryByRole('button', { name: 'Reload page' })).not.toBeInTheDocument()
  })

  it('says at the reload offer that unsaved answers are sent again after the reload', () => {
    render(
      <SaveLine
        s={{ isExam: false, answerSaves: { unsaved: 1, refusedNumbers: [], hasAnswers: true } }}
      />,
    )
    act(() => setConnectionStatus('slow'))
    act(() => vi.advanceTimersByTime(STALL_ESCAPE_MS))

    expect(
      screen.getByText('Answers that are not saved yet are sent again after the reload.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Reloading loses/)).not.toBeInTheDocument()
  })

  it('does not offer the reload early when the clock of the device jumps during the wait', () => {
    setConnectionStatus('slow')
    vi.setSystemTime(Date.now() + 3_600_000)
    render(
      <SaveLine
        s={{ isExam: false, answerSaves: { unsaved: 1, refusedNumbers: [], hasAnswers: true } }}
      />,
    )
    act(() => vi.advanceTimersByTime(STALL_ESCAPE_MS - 1))
    expect(screen.queryByRole('button', { name: 'Reload page' })).not.toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1))
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument()
  })

  const saved = { unsaved: 0, refusedNumbers: [], hasAnswers: true }
  const noNetwork = () => Promise.reject(new TypeError('Failed to fetch'))

  it('does not say "No internet" before the time is over, when only the server time cannot be read', async () => {
    vi.stubGlobal('fetch', noNetwork)
    render(<SaveLine s={{ isExam: true, answerSaves: saved }} />)
    await act(() => vi.advanceTimersByTimeAsync(10_000))

    expect(screen.getByRole('status')).toHaveTextContent('All answers saved')
    expect(screen.queryByText(/No internet/)).not.toBeInTheDocument()
  })

  it('keeps the slow-saving text when the time is over and the server time cannot be read', async () => {
    vi.stubGlobal('fetch', noNetwork)
    setConnectionStatus('slow')
    render(<SaveLine s={{ isExam: true, answerSaves: saved }} timeOver />)
    await act(() => vi.advanceTimersByTimeAsync(10_000))

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Saving takes longer than usual. The exam is submitted after that. Keep this page open.',
    )
  })

  it('reloads the page when the student presses Reload page, and offers it no more once the calls go out', () => {
    render(
      <SaveLine
        s={{ isExam: false, answerSaves: { unsaved: 1, refusedNumbers: [], hasAnswers: true } }}
      />,
    )
    act(() => setConnectionStatus('slow'))
    act(() => vi.advanceTimersByTime(STALL_ESCAPE_MS))
    fireEvent.click(screen.getByRole('button', { name: 'Reload page' }))
    expect(reload).toHaveBeenCalledTimes(1)

    act(() => setConnectionStatus('ok'))
    act(() => setConnectionStatus('slow'))
    expect(screen.queryByRole('button', { name: 'Reload page' })).not.toBeInTheDocument()
  })
})
