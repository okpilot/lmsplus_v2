import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import IdentityError from './error'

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

describe('identity step error screen', () => {
  it('reports the error and offers the dashboard', () => {
    const error = new Error('boom')

    render(<IdentityError error={error} retry={vi.fn()} />)

    expect(mockBoundary).toHaveBeenCalledWith(error)
    expect(screen.getByRole('link', { name: 'Open the dashboard' })).toHaveAttribute(
      'href',
      '/app/dashboard',
    )
  })

  it('loads the page again when the server answers', async () => {
    const retry = vi.fn()
    render(<IdentityError error={new Error('x')} retry={retry} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(retry).toHaveBeenCalledTimes(1))
  })

  it('says to check the connection and does not load while the network is down', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    const retry = vi.fn()
    render(<IdentityError error={new Error('x')} retry={retry} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Check your connection and try again.')).toBeVisible()
    expect(retry).not.toHaveBeenCalled()
  })
})
