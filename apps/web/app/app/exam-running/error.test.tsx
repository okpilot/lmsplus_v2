import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ExamRunningError from './error'

const mockBoundary = vi.hoisted(() => vi.fn())
vi.mock('@/app/_hooks/use-boundary-error', () => ({ useBoundaryError: mockBoundary }))

beforeEach(() => {
  vi.resetAllMocks()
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
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('centres the card in the full page height like the block card', () => {
    const { container } = render(<ExamRunningError error={new Error('x')} retry={vi.fn()} />)
    expect(container.firstElementChild?.className).toContain('min-h-screen')
    expect(container.firstElementChild?.className).not.toContain('min-h-(--half-screen)')
  })
})
