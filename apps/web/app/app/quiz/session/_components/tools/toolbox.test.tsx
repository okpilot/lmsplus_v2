import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { QuizToolbox } from './toolbox'

function setup(calculatorOpen: boolean) {
  const tools = {
    calculatorOpen,
    openCalculator: vi.fn(),
    closeCalculator: vi.fn(),
    focusCalculator: vi.fn(),
  } as unknown as React.ComponentProps<typeof QuizToolbox>['tools']
  render(<QuizToolbox tools={tools} />)
  return tools
}

describe('QuizToolbox', () => {
  it('shows a collapsed dialog-opening Calculator button without aria-pressed while closed', () => {
    setup(false)
    const btn = screen.getByRole('button', { name: 'Calculator' })
    expect(btn).toHaveAttribute('aria-haspopup', 'dialog')
    expect(btn).toHaveAttribute('aria-expanded', 'false')
    expect(btn).not.toHaveAttribute('aria-pressed')
  })

  it('opens the calculator when clicked while closed', () => {
    const tools = setup(false)
    fireEvent.click(screen.getByRole('button', { name: 'Calculator' }))
    expect(tools.openCalculator).toHaveBeenCalledOnce()
    expect(tools.focusCalculator).not.toHaveBeenCalled()
  })

  it('shows an expanded button and brings the calculator forward on click while open', () => {
    const tools = setup(true)
    const btn = screen.getByRole('button', { name: 'Calculator' })
    expect(btn).toHaveAttribute('aria-expanded', 'true')
    expect(btn).not.toHaveAttribute('aria-pressed')
    fireEvent.click(btn)
    expect(tools.focusCalculator).toHaveBeenCalledOnce()
    expect(tools.closeCalculator).not.toHaveBeenCalled()
    expect(tools.openCalculator).not.toHaveBeenCalled()
  })
})
