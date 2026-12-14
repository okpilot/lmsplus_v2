import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useQuizTools } from './use-quiz-tools'

afterEach(() => {
  document.body.innerHTML = ''
})

function button(): HTMLButtonElement {
  const b = document.createElement('button')
  document.body.append(b)
  return b
}

describe('useQuizTools viewer', () => {
  it('tracks viewer open and closed', () => {
    const { result } = renderHook(() => useQuizTools())
    expect(result.current.viewerOpen).toBe(false)
    act(() => result.current.openViewer(button()))
    expect(result.current.viewerOpen).toBe(true)
    act(() => result.current.closeViewer())
    expect(result.current.viewerOpen).toBe(false)
  })

  it('returns focus to the figure button on close', () => {
    const fig = button()
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openViewer(fig))
    act(() => result.current.closeViewer())
    expect(document.activeElement).toBe(fig)
  })

  it('does not focus an opener that left the document', () => {
    const fig = button()
    const other = button()
    other.focus()
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openViewer(fig))
    fig.remove()
    act(() => result.current.closeViewer())
    expect(document.activeElement).toBe(other)
  })

  it('does not focus an opener inside an inert subtree', () => {
    const wrap = document.createElement('div')
    document.body.append(wrap)
    const fig = document.createElement('button')
    wrap.append(fig)
    const other = button()
    other.focus()
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openViewer(fig))
    wrap.setAttribute('inert', '')
    act(() => result.current.closeViewer())
    expect(document.activeElement).toBe(other)
  })

  it('keeps the calculator position across viewer open and close', () => {
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.moveCalculator({ x: 120, y: 80 }))
    act(() => result.current.openViewer(button()))
    act(() => result.current.closeViewer())
    expect(result.current.calculatorPos).toEqual({ x: 120, y: 80 })
  })
})
