import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { QuizToolbox } from './toolbox'

function setup(calculatorOpen: boolean) {
  const tools = {
    calculatorOpen,
    openCalculator: vi.fn(),
    closeCalculator: vi.fn(),
  } as unknown as React.ComponentProps<typeof QuizToolbox>['tools']
  render(<QuizToolbox tools={tools} />)
  return tools
}

describe('QuizToolbox', () => {
  it('shows an unpressed Calculator button while the window is closed', () => {
    setup(false)
    const btn = screen.getByRole('button', { name: 'Calculator' })
    expect(btn).toHaveAttribute('aria-pressed', 'false')
    expect(btn).toHaveAttribute('aria-haspopup', 'dialog')
  })

  it('opens the calculator when clicked while closed', () => {
    const tools = setup(false)
    fireEvent.click(screen.getByRole('button', { name: 'Calculator' }))
    expect(tools.openCalculator).toHaveBeenCalledOnce()
    expect(tools.closeCalculator).not.toHaveBeenCalled()
  })

  it('shows a pressed button and closes the calculator on click while open', () => {
    const tools = setup(true)
    const btn = screen.getByRole('button', { name: 'Calculator' })
    expect(btn).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(btn)
    expect(tools.closeCalculator).toHaveBeenCalledOnce()
    expect(tools.openCalculator).not.toHaveBeenCalled()
  })
})
