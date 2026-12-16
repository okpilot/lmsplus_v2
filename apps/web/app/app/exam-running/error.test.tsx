import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ExamRunningError from './error'

const mockBoundary = vi.hoisted(() => vi.fn())
vi.mock('@/app/_hooks/use-boundary-error', () => ({ useBoundaryError: mockBoundary }))

const mockFetch = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  mockFetch.mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', mockFetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ExamRunningError', () => {
  it('reports the error and shows the message', () => {
    const error = new Error('boom')
    render(<ExamRunningError error={error} retry={vi.fn()} />)
    expect(mockBoundary).toHaveBeenCalledWith(error)
    expect(
      screen.getByText('If the exam does not open, contact your invigilator.'),
    ).toBeInTheDocument()
  })

  it('calls retry when Try again is pressed', async () => {
    const retry = vi.fn()
    render(<ExamRunningError error={new Error('x')} retry={retry} />)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(retry).toHaveBeenCalledTimes(1))
  })

  it('keeps the card and does not retry while the network is down', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    const retry = vi.fn()
    render(<ExamRunningError error={new Error('x')} retry={retry} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Check your connection and try again.')).toBeVisible()
    expect(retry).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    expect(
      screen.getByText('If the exam does not open, contact your invigilator.'),
    ).toBeInTheDocument()
  })

  it('does not retry when the server answers with an error', async () => {
    mockFetch.mockResolvedValue({ ok: false })
    const retry = vi.fn()
    render(<ExamRunningError error={new Error('x')} retry={retry} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Check your connection and try again.')).toBeVisible()
    expect(retry).not.toHaveBeenCalled()
  })

  it('hides the connection line once a press gets through', async () => {
    mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const retry = vi.fn()
    render(<ExamRunningError error={new Error('x')} retry={retry} />)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Check your connection and try again.')

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(retry).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Check your connection and try again.')).not.toBeInTheDocument()
  })

  it('centres the card in the full page height like the block card', () => {
    const { container } = render(<ExamRunningError error={new Error('x')} retry={vi.fn()} />)
    expect(container.firstElementChild?.className).toContain('min-h-screen')
    expect(container.firstElementChild?.className).not.toContain('min-h-(--half-screen)')
  })
})
