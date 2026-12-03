import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockCaptureException = vi.hoisted(() => vi.fn())

vi.mock('@sentry/nextjs', () => ({ captureException: mockCaptureException }))

import InvigilationReportError from './error'

beforeEach(() => {
  vi.resetAllMocks()
})

describe('InvigilationReportError', () => {
  const boom = new Error('boom')

  it('shows the failure message', () => {
    render(<InvigilationReportError error={boom} retry={vi.fn()} />)
    expect(screen.getByText('Failed to load this report.')).toBeInTheDocument()
  })

  it('reports the error to Sentry', () => {
    render(<InvigilationReportError error={boom} retry={vi.fn()} />)
    expect(mockCaptureException).toHaveBeenCalledWith(boom)
  })

  it('calls retry when Try again is clicked', () => {
    const retry = vi.fn()
    render(<InvigilationReportError error={boom} retry={retry} />)
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})
