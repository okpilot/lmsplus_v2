import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import DocsSlugError from './error'

const mockBoundary = vi.hoisted(() => vi.fn())
vi.mock('@/app/_hooks/use-boundary-error', () => ({ useBoundaryError: mockBoundary }))

beforeEach(() => {
  vi.resetAllMocks()
})

describe('DocsSlugError', () => {
  it('reports the error and shows the message', () => {
    const error = new Error('boom')
    render(<DocsSlugError error={error} retry={vi.fn()} />)
    expect(mockBoundary).toHaveBeenCalledWith(error)
    expect(screen.getByText('This docs page could not be loaded.')).toBeInTheDocument()
  })

  it('calls retry when Try again is pressed', async () => {
    const retry = vi.fn()
    render(<DocsSlugError error={new Error('x')} retry={retry} />)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})
