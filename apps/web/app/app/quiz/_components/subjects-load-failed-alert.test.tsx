import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SubjectsLoadFailedAlert } from './subjects-load-failed-alert'

describe('SubjectsLoadFailedAlert', () => {
  it('calls onRetry when Try again is clicked', async () => {
    const onRetry = vi.fn()
    render(<SubjectsLoadFailedAlert onRetry={onRetry} />)

    expect(screen.getByRole('alert')).toHaveTextContent('Quiz subjects could not be loaded.')
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: 'Try again' }))

    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('shows a disabled aria-busy Retrying… button while pending', () => {
    render(<SubjectsLoadFailedAlert onRetry={vi.fn()} pending />)

    const button = screen.getByRole('button', { name: 'Retrying…' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('enables Try again when not pending', () => {
    render(<SubjectsLoadFailedAlert onRetry={vi.fn()} />)

    const button = screen.getByRole('button', { name: 'Try again' })
    expect(button).toBeEnabled()
    expect(button).not.toHaveAttribute('aria-busy')
  })

  it('renders a custom message when one is given', () => {
    render(<SubjectsLoadFailedAlert onRetry={vi.fn()} message="Topics could not be loaded." />)

    expect(screen.getByRole('alert')).toHaveTextContent('Topics could not be loaded.')
    expect(screen.queryByText('Quiz subjects could not be loaded.')).not.toBeInTheDocument()
  })
})
