import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockCaptureException = vi.hoisted(() => vi.fn())

vi.mock('@sentry/nextjs', () => ({ captureException: mockCaptureException }))

import { POLL_MS } from '../_components/live-refresh'
import SittingError from './error'

beforeEach(() => {
  vi.resetAllMocks()
})

describe('SittingError', () => {
  const boom = new Error('boom')

  it('shows the failure message', () => {
    render(<SittingError error={boom} retry={vi.fn()} />)
    expect(screen.getByText('Failed to load this sitting.')).toBeInTheDocument()
  })

  it('reports the error to Sentry', () => {
    render(<SittingError error={boom} retry={vi.fn()} />)
    expect(mockCaptureException).toHaveBeenCalledWith(boom)
  })

  it('calls retry when Try again is clicked', () => {
    const retry = vi.fn()
    render(<SittingError error={boom} retry={retry} />)
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  describe('auto-retry', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    it('calls retry once per POLL_MS while visible', () => {
      const retry = vi.fn()
      render(<SittingError error={boom} retry={retry} />)
      vi.advanceTimersByTime(POLL_MS - 1)
      expect(retry).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(retry).toHaveBeenCalledTimes(1)
    })

    it('stops after 3 automatic retries', () => {
      const retry = vi.fn()
      render(<SittingError error={boom} retry={retry} />)
      vi.advanceTimersByTime(POLL_MS * 10)
      expect(retry).toHaveBeenCalledTimes(3)
    })

    it('keeps the cap across a new error prop and resets on manual retry', () => {
      const retry = vi.fn()
      const { rerender } = render(<SittingError error={boom} retry={retry} />)
      vi.advanceTimersByTime(POLL_MS * 5)
      rerender(<SittingError error={new Error('again')} retry={retry} />)
      vi.advanceTimersByTime(POLL_MS * 5)
      expect(retry).toHaveBeenCalledTimes(3)
      fireEvent.click(screen.getByRole('button', { name: /try again/i }))
      expect(retry).toHaveBeenCalledTimes(4)
      vi.advanceTimersByTime(POLL_MS * 10)
      expect(retry).toHaveBeenCalledTimes(7)
    })

    it('skips retry while the tab is hidden', () => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
      const retry = vi.fn()
      render(<SittingError error={boom} retry={retry} />)
      vi.advanceTimersByTime(POLL_MS * 3)
      expect(retry).not.toHaveBeenCalled()
    })

    it('clears the interval on unmount', () => {
      const retry = vi.fn()
      const { unmount } = render(<SittingError error={boom} retry={retry} />)
      unmount()
      vi.advanceTimersByTime(POLL_MS * 3)
      expect(retry).not.toHaveBeenCalled()
    })
  })
})
