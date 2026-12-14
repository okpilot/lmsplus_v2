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

const button = () => screen.getByRole('button', { name: 'Calculator' })

describe('QuizToolbox', () => {
  it('shows an unpressed Calculator button while closed', () => {
    setup(false)
    expect(button()).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows a pressed Calculator button while open', () => {
    setup(true)
    expect(button()).toHaveAttribute('aria-pressed', 'true')
  })

  it('opens the calculator, passing the clicked button as opener, when clicked while closed', () => {
    const tools = setup(false)
    fireEvent.click(button())
    expect(tools.openCalculator).toHaveBeenCalledExactlyOnceWith(button())
    expect(tools.closeCalculator).not.toHaveBeenCalled()
  })

  it('closes the calculator when clicked while open', () => {
    const tools = setup(true)
    fireEvent.click(button())
    expect(tools.closeCalculator).toHaveBeenCalledOnce()
    expect(tools.openCalculator).not.toHaveBeenCalled()
  })

  it('exposes no aria-expanded or aria-haspopup on the button', () => {
    setup(false)
    expect(button()).not.toHaveAttribute('aria-expanded')
    expect(button()).not.toHaveAttribute('aria-haspopup')
  })
})
