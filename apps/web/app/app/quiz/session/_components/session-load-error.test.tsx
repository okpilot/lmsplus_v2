import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SessionLoadError } from './session-load-error'

describe('SessionLoadError', () => {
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
