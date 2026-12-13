import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useQuizTools } from './use-quiz-tools'

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('useQuizTools', () => {
  it('starts with the calculator closed', () => {
    const { result } = renderHook(() => useQuizTools())
    expect(result.current.calculatorOpen).toBe(false)
  })

  it('reports the calculator open after openCalculator', () => {
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openCalculator())
    expect(result.current.calculatorOpen).toBe(true)
  })

  it('returns focus to the element that opened the calculator when it closes', () => {
    const opener = document.createElement('button')
    const other = document.createElement('button')
    document.body.append(opener, other)
    const { result } = renderHook(() => useQuizTools())
    opener.focus()
    act(() => result.current.openCalculator())
    other.focus()
    act(() => result.current.closeCalculator())
    expect(result.current.calculatorOpen).toBe(false)
    expect(document.activeElement).toBe(opener)
  })
})

describe('useQuizTools highlight', () => {
  it('raises highlight on focusCalculator and clears it 600 ms later', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openCalculator())
    expect(result.current.highlight).toBe(false)
    act(() => result.current.focusCalculator())
    expect(result.current.highlight).toBe(true)
    act(() => vi.advanceTimersByTime(599))
    expect(result.current.highlight).toBe(true)
    act(() => vi.advanceTimersByTime(1))
    expect(result.current.highlight).toBe(false)
  })

  it('restarts the 600 ms window when focusCalculator is called again', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openCalculator())
    act(() => result.current.focusCalculator())
    act(() => vi.advanceTimersByTime(400))
    act(() => result.current.focusCalculator())
    act(() => vi.advanceTimersByTime(400))
    expect(result.current.highlight).toBe(true)
    act(() => vi.advanceTimersByTime(200))
    expect(result.current.highlight).toBe(false)
  })

  it('resets highlight when the calculator closes', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openCalculator())
    act(() => result.current.focusCalculator())
    act(() => result.current.closeCalculator())
    expect(result.current.highlight).toBe(false)
  })

  it('does not change the element focus returns to when focusCalculator runs', () => {
    const opener = document.createElement('button')
    const other = document.createElement('button')
    document.body.append(opener, other)
    const { result } = renderHook(() => useQuizTools())
    opener.focus()
    act(() => result.current.openCalculator())
    other.focus()
    act(() => result.current.focusCalculator())
    act(() => result.current.closeCalculator())
    expect(document.activeElement).toBe(opener)
  })
})
