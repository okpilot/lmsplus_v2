import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ChangeAnswerButton } from './change-answer-button'

describe('Change Answer button', () => {
  it('calls onClick and shows no tooltip when enabled', async () => {
    const onClick = vi.fn()
    render(<ChangeAnswerButton disabled={false} reason="Not now" onClick={onClick} />)
    await userEvent.click(screen.getByRole('button', { name: 'Change Answer' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Not now')).toBeNull()
  })

  it('renders a disabled button and no tooltip when disabled without a reason', async () => {
    render(<ChangeAnswerButton disabled />)
    const button = screen.getByRole('button', { name: 'Change Answer' })
    expect(button).toBeDisabled()
    await userEvent.hover(button.parentElement as HTMLElement)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('shows the reason on hover when disabled with a reason', async () => {
    render(<ChangeAnswerButton disabled reason="The exam is locked." />)
    const button = screen.getByRole('button', { name: 'Change Answer' })
    expect(button).toBeDisabled()
    await userEvent.hover(button.parentElement as HTMLElement)
    expect(await screen.findByText('The exam is locked.')).toBeInTheDocument()
  })
})
