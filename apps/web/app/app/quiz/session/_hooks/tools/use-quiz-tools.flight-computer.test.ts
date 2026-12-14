import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from './use-quiz-tools'

function stubDesktop(desktop: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: desktop,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

const toggle = (attr: string): HTMLButtonElement => {
  const b = document.createElement('button')
  b.setAttribute(attr, '')
  document.body.append(b)
  return b
}

describe('useQuizTools flight computer', () => {
  it('opens and closes the flight computer with one toggle', () => {
    stubDesktop(true)
    const { result } = renderHook(() => useQuizTools())
    expect(result.current.flightComputerOpen).toBe(false)
    act(() => result.current.toggleFlightComputer())
    expect(result.current.flightComputerOpen).toBe(true)
    act(() => result.current.toggleFlightComputer())
    expect(result.current.flightComputerOpen).toBe(false)
  })

  it('ranks windows by when they were last opened or clicked', () => {
    stubDesktop(true)
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openCalculator())
    act(() => result.current.toggleFlightComputer())
    expect([
      result.current.stackRank('calculator'),
      result.current.stackRank('flightComputer'),
    ]).toEqual([0, 1])
    act(() => result.current.focusTool('calculator'))
    expect([
      result.current.stackRank('calculator'),
      result.current.stackRank('flightComputer'),
    ]).toEqual([1, 0])
  })

  it('keeps the other window on top after the top window closes', () => {
    stubDesktop(true)
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openCalculator())
    act(() => result.current.toggleFlightComputer())
    act(() => result.current.toggleFlightComputer())
    expect(result.current.stackRank('calculator')).toBe(0)
    expect(result.current.flightComputerOpen).toBe(false)
  })

  it('returns focus to the flight computer toggle, not the calculator toggle, when the flight computer closes', () => {
    stubDesktop(true)
    const calcToggle = toggle('data-calculator-toggle')
    const fcToggle = toggle('data-fc-toggle')
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openCalculator(calcToggle))
    act(() => result.current.toggleFlightComputer(fcToggle))
    calcToggle.focus()
    act(() => result.current.toggleFlightComputer(fcToggle))
    expect(document.activeElement).toBe(fcToggle)
  })

  it('names the flight computer as the front window tool on a desktop', () => {
    stubDesktop(true)
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openCalculator())
    act(() => result.current.toggleFlightComputer())
    expect(result.current.frontTool()).toBe('flightComputer')
  })

  it('skips an open flight computer that is not mounted below sm', () => {
    stubDesktop(false)
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openCalculator())
    act(() => result.current.toggleFlightComputer())
    expect(result.current.flightComputerOpen).toBe(true)
    expect(result.current.frontTool()).toBe('calculator')
  })
})
