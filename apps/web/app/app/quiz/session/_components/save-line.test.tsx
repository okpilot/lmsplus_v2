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
  it('reloads the page when the student presses Reload page, and offers it no more once the calls go out', () => {
    render(
      <SaveLine
        s={{ isExam: false, answerSaves: { unsaved: 1, refusedNumbers: [], hasAnswers: true } }}
      />,
    )
    act(() => setConnectionStatus('offline'))
    act(() => vi.advanceTimersByTime(STALL_ESCAPE_MS))
    fireEvent.click(screen.getByRole('button', { name: 'Reload page' }))
    expect(reload).toHaveBeenCalledTimes(1)

    act(() => setConnectionStatus('ok'))
    act(() => setConnectionStatus('offline'))
    expect(screen.queryByRole('button', { name: 'Reload page' })).not.toBeInTheDocument()
  })
})
