import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PasswordChangedError from './error'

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

describe('password changed error screen', () => {
  it('reports the error, says that the password was changed and offers the sign-in page', () => {
    const error = new Error('boom')

    render(<PasswordChangedError error={error} retry={vi.fn()} />)

    expect(mockBoundary).toHaveBeenCalledWith(error)
    expect(
      screen.getByText('Your password was changed. Try again, or go to the sign-in page.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to the sign-in page' })).toHaveAttribute(
      'href',
      '/',
    )
  })

  it('loads the page again when the server answers', async () => {
    const retry = vi.fn()
    render(<PasswordChangedError error={new Error('x')} retry={retry} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(retry).toHaveBeenCalledTimes(1))
  })

  it('says to check the connection and does not load while the network is down', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    const retry = vi.fn()
    render(<PasswordChangedError error={new Error('x')} retry={retry} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Check your connection and try again.')).toBeVisible()
    expect(retry).not.toHaveBeenCalled()
  })
})
