import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SessionLoadError } from './session-load-error'

describe('SessionLoadError', () => {
  it('shows the message and hint in the alert and the button outside it', () => {
    render(<SessionLoadError message="Failed" hint="Check your connection." onRetry={vi.fn()} />)

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Failed')
    expect(alert).toHaveTextContent('Check your connection.')
    const button = screen.getByRole('button', { name: 'Try again' })
    expect(alert).not.toContainElement(button)
  })

  it('fills the viewport height like the sibling error screens', () => {
    const { container } = render(<SessionLoadError message="Failed" onRetry={vi.fn()} />)

    expect(container.firstElementChild).toHaveClass('min-h-dvh')
  })

  it('disables Try again while the refresh is pending', () => {
    render(<SessionLoadError message="Failed" onRetry={vi.fn()} pending />)

    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled()
  })

  it('calls onRetry once per press when idle', async () => {
    const onRetry = vi.fn()
    render(<SessionLoadError message="Failed" onRetry={onRetry} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
