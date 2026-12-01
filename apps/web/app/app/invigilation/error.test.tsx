import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockCaptureException = vi.hoisted(() => vi.fn())

vi.mock('@sentry/nextjs', () => ({ captureException: mockCaptureException }))

import InvigilationError from './error'

beforeEach(() => {
  vi.resetAllMocks()
})

describe('InvigilationError', () => {
  const boom = new Error('boom')

  it('shows the failure message', () => {
    render(<InvigilationError error={boom} retry={vi.fn()} />)
    expect(screen.getByText('Failed to load sittings.')).toBeInTheDocument()
  })

  it('reports the error to Sentry', () => {
    render(<InvigilationError error={boom} retry={vi.fn()} />)
    expect(mockCaptureException).toHaveBeenCalledWith(boom)
  })

  it('calls retry when Try again is clicked', () => {
    const retry = vi.fn()
    render(<InvigilationError error={boom} retry={retry} />)
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})
