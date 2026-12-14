import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dialog } from '@/components/ui/dialog'
import { FigureToolbar } from './figure-toolbar'

afterEach(cleanup)

function setup(over: { calculatorOpen?: boolean; cardOpen?: boolean } = {}) {
  const p = {
    zoom: 1.5,
    onZoomIn: vi.fn(),
    onZoomOut: vi.fn(),
    onFit: vi.fn(),
    card: { open: over.cardOpen ?? true, onToggle: vi.fn() },
    tools: {
      calculatorOpen: over.calculatorOpen ?? false,
      openCalculator: vi.fn(),
      closeCalculator: vi.fn(),
    },
  }
  render(
    <Dialog open>
      <FigureToolbar {...p} />
    </Dialog>,
  )
  return p
}

describe('figure toolbar', () => {
  it('shows the zoom percentage', () => {
    setup()
    expect(screen.getByText('150%')).toBeInTheDocument()
  })

  it('zooms with the + and - buttons', async () => {
    const p = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(p.onZoomIn).toHaveBeenCalledTimes(1)
    expect(p.onZoomOut).toHaveBeenCalledTimes(1)
  })

  it('fits the figure and shows the word Fit', async () => {
    const p = setup()
    const fit = screen.getByRole('button', { name: 'Fit to screen' })
    expect(fit).toHaveTextContent('Fit')
    await userEvent.click(fit)
    expect(p.onFit).toHaveBeenCalledTimes(1)
  })

  it('hides the Fit word below sm and keeps the icon', () => {
    setup()
    const label = screen.getByText('Fit')
    expect(label.className.split(/\s+/)).toEqual(expect.arrayContaining(['max-sm:hidden']))
    expect(
      screen.getByRole('button', { name: 'Fit to screen' }).querySelector('svg'),
    ).not.toBeNull()
  })

  it('opens the calculator from its toggle and reports it unpressed', async () => {
    const p = setup()
    const toggle = screen.getByRole('button', { name: 'Calculator' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(toggle)
    expect(p.tools.openCalculator).toHaveBeenCalledWith(toggle)
  })

  it('marks the Calculator toggle with the viewer-calculator test id', () => {
    setup()
    expect(screen.getByRole('button', { name: 'Calculator' })).toHaveAttribute(
      'data-testid',
      'viewer-calculator',
    )
  })

  it('closes the calculator on a second click and reports it pressed', async () => {
    const p = setup({ calculatorOpen: true })
    const toggle = screen.getByRole('button', { name: 'Calculator' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(toggle)
    expect(p.tools.closeCalculator).toHaveBeenCalledTimes(1)
  })

  it('has a Close button', () => {
    setup()
    expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled()
  })
})

describe('figure toolbar question toggle', () => {
  it('shows a pressed Question toggle while the card is shown', () => {
    setup({ cardOpen: true })
    expect(screen.getByRole('button', { name: 'Question' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows an unpressed Question toggle while the card is hidden', () => {
    setup({ cardOpen: false })
    expect(screen.getByRole('button', { name: 'Question' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('calls card onToggle once when the Question toggle is clicked', async () => {
    const p = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Question' }))
    expect(p.card.onToggle).toHaveBeenCalledTimes(1)
  })

  it('marks the Question toggle so focus can return to it', () => {
    setup()
    expect(screen.getByRole('button', { name: 'Question' })).toHaveAttribute('data-card-toggle')
  })
})

describe('figure toolbar flight computer button', () => {
  function setupFc(flightComputerOpen: boolean, desktop = true) {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: desktop,
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    const p = {
      zoom: 1,
      onZoomIn: vi.fn(),
      onZoomOut: vi.fn(),
      onFit: vi.fn(),
      card: { open: true, onToggle: vi.fn() },
      tools: {
        calculatorOpen: false,
        openCalculator: vi.fn(),
        closeCalculator: vi.fn(),
        flightComputerOpen,
        toggleFlightComputer: vi.fn(),
      },
    }
    render(
      <Dialog open>
        <FigureToolbar {...p} />
      </Dialog>,
    )
    return p
  }
  const fc = () => screen.getByRole('button', { name: 'Flight computer' })

  afterEach(() => vi.unstubAllGlobals())

  it('shows an unpressed button while closed and a pressed one while open', () => {
    setupFc(false)
    expect(fc()).toHaveAttribute('aria-pressed', 'false')
    cleanup()
    setupFc(true)
    expect(fc()).toHaveAttribute('aria-pressed', 'true')
  })

  it('toggles the flight computer with the clicked button on each click', async () => {
    const p = setupFc(true)
    await userEvent.click(fc())
    await userEvent.click(fc())
    expect(p.tools.toggleFlightComputer).toHaveBeenNthCalledWith(1, fc())
    expect(p.tools.toggleFlightComputer).toHaveBeenCalledTimes(2)
  })

  it('marks the button for tests and for focus return', () => {
    setupFc(false)
    expect(fc()).toHaveAttribute('data-testid', 'viewer-flight-computer')
    expect(fc()).toHaveAttribute('data-fc-toggle')
  })

  it('shows no Flight computer button below sm', () => {
    setupFc(false, false)
    expect(screen.queryByRole('button', { name: 'Flight computer' })).toBeNull()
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
