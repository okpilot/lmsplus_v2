import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ViewerToolProps, ViewerToolToggles } from './viewer-tool-toggles'

beforeEach(() => {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: true,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function setup(over: Record<string, unknown> = {}) {
  const toggleChartTool = vi.fn()
  const tools = {
    calculatorOpen: false,
    openCalculator: vi.fn(),
    closeCalculator: vi.fn(),
    plotterOpen: false,
    dividersOpen: false,
    toggleChartTool,
    ...over,
  } as unknown as ViewerToolProps
  render(<ViewerToolToggles tools={tools} />)
  return { toggleChartTool }
}

describe('viewer chart tool toggles', () => {
  it('shows Protractor and Dividers buttons that are not pressed while both tools are hidden', () => {
    setup()
    expect(screen.getByRole('button', { name: 'Protractor' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(screen.getByRole('button', { name: 'Dividers' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(screen.getByTestId('viewer-protractor')).toBe(
      screen.getByRole('button', { name: 'Protractor' }),
    )
    expect(screen.getByTestId('viewer-dividers')).toBe(
      screen.getByRole('button', { name: 'Dividers' }),
    )
  })

  it('toggles each tool by its own button', async () => {
    const { toggleChartTool } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Protractor' }))
    expect(toggleChartTool).toHaveBeenLastCalledWith('plotter')
    await userEvent.click(screen.getByRole('button', { name: 'Dividers' }))
    expect(toggleChartTool).toHaveBeenLastCalledWith('dividers')
    expect(toggleChartTool).toHaveBeenCalledTimes(2)
  })

  it('shows a pressed button for an open tool and calls the same toggle to hide it', async () => {
    const { toggleChartTool } = setup({ plotterOpen: true, dividersOpen: true })
    const p = screen.getByRole('button', { name: 'Protractor' })
    expect(p).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Dividers' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(p)
    expect(toggleChartTool).toHaveBeenCalledWith('plotter')
  })

  it('has no close button for either tool', () => {
    setup({ plotterOpen: true, dividersOpen: true })
    expect(screen.queryByRole('button', { name: /close|✕|×/i })).toBeNull()
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(
      expect.arrayContaining(['Calculator', 'Protractor', 'Dividers']),
    )
  })

  it('shows the toggles below sm too', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: false,
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    setup()
    expect(screen.getByRole('button', { name: 'Protractor' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dividers' })).toBeInTheDocument()
  })
})
