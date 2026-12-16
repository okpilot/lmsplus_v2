import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }))

import * as Sentry from '@sentry/nextjs'
import QuizSessionError from './error'

const mockFetch = vi.fn()

beforeEach(() => {
  mockFetch.mockReset()
  mockFetch.mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', mockFetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('QuizSessionError', () => {
  it('reports the error and lets the student try again', async () => {
    const error = new Error('boom')
    const retry = vi.fn()

    render(<QuizSessionError error={error} retry={retry} />)
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))

    expect(Sentry.captureException).toHaveBeenCalledWith(error)
    await waitFor(() => expect(retry).toHaveBeenCalledOnce())
  })

  it('keeps the card and does not retry while the network is down', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    const retry = vi.fn()
    render(<QuizSessionError error={new Error('boom')} retry={retry} />)

    await userEvent.click(screen.getByRole('button', { name: /try again/i }))

    expect(await screen.findByText('Check your connection and try again.')).toBeVisible()
    expect(retry).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /try again/i })).toBeEnabled()
  })

  it('fills the viewport height', () => {
    const { container } = render(<QuizSessionError error={new Error('boom')} retry={vi.fn()} />)
    expect(container.firstElementChild).toHaveClass('min-h-dvh')
  })

  it('titles the failure with a level-2 heading', () => {
    render(<QuizSessionError error={new Error('boom')} retry={vi.fn()} />)
    expect(screen.getByRole('heading', { level: 2, name: 'Something went wrong' })).toBeVisible()
  })

  it('shows the load failure in an alert empty state', () => {
    render(<QuizSessionError error={new Error('boom')} retry={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveAttribute('data-slot', 'empty-header')
    expect(screen.getByRole('alert')).toHaveTextContent('This quiz could not be loaded.')
  })

  it('centres the failure in the page area like sibling boundaries', () => {
    render(<QuizSessionError error={new Error('boom')} retry={vi.fn()} />)
    const wrapper = screen.getByRole('alert').closest('div.grid') as HTMLElement
    expect(wrapper.className).toContain('min-h-dvh')
    expect(wrapper.className).toContain('place-items-center')
    expect(wrapper.className).toContain('px-gutter')
  })

  it('renders Try again as a non-submitting button', () => {
    render(<QuizSessionError error={new Error('boom')} retry={vi.fn()} />)
    expect(screen.getByRole('button', { name: /try again/i })).toHaveAttribute('type', 'button')
  })
})
