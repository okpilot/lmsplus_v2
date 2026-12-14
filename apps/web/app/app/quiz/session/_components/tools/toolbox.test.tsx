import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

describe('QuizToolbox flight computer button', () => {
  function setupFc(flightComputerOpen: boolean, desktop = true) {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: desktop,
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    const tools = {
      calculatorOpen: false,
      openCalculator: vi.fn(),
      closeCalculator: vi.fn(),
      flightComputerOpen,
      toggleFlightComputer: vi.fn(),
    } as unknown as React.ComponentProps<typeof QuizToolbox>['tools']
    render(<QuizToolbox tools={tools} />)
    return tools
  }
  const fc = () => screen.getByRole('button', { name: 'Flight computer' })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('shows an unpressed Flight computer button while closed and a pressed one while open', () => {
    setupFc(false)
    expect(fc()).toHaveAttribute('aria-pressed', 'false')
    cleanup()
    setupFc(true)
    expect(fc()).toHaveAttribute('aria-pressed', 'true')
  })

  it('toggles the flight computer, passing the clicked button, on every click', () => {
    const tools = setupFc(true)
    fireEvent.click(fc())
    fireEvent.click(fc())
    expect(tools.toggleFlightComputer).toHaveBeenNthCalledWith(1, fc())
    expect(tools.toggleFlightComputer).toHaveBeenCalledTimes(2)
  })

  it('marks the button for tests and for focus return', () => {
    setupFc(false)
    expect(fc()).toHaveAttribute('data-testid', 'toolbox-flight-computer')
    expect(fc()).toHaveAttribute('data-fc-toggle')
  })

  it('shows no Flight computer button below sm', () => {
    setupFc(false, false)
    expect(screen.queryByRole('button', { name: 'Flight computer' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Calculator' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'How to use the tools' })).toBeInTheDocument()
  })

  it('shows the how-to-use help button', () => {
    setupFc(false)
    expect(screen.getByRole('button', { name: 'How to use the tools' })).toHaveAttribute(
      'data-testid',
      'tool-help',
    )
  })
})

describe('QuizToolbox chart tools', () => {
  it('has no Protractor or Dividers button because the question card holds no chart', () => {
    setup(false)
    expect(screen.getByRole('button', { name: 'Calculator' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Protractor' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Dividers' })).toBeNull()
  })
})
