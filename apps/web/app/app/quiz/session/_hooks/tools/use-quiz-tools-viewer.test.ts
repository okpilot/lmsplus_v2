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

  it('dismisses the viewer without moving focus to the figure button', () => {
    const fig = button()
    const other = button()
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openViewer(fig))
    other.focus()
    act(() => result.current.dismissViewer())
    expect(result.current.viewerOpen).toBe(false)
    expect(document.activeElement).toBe(other)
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

  it('returns focus to the figure button when the outside wrapper is still aria-hidden at close', () => {
    const wrap = document.createElement('div')
    wrap.setAttribute('aria-hidden', 'true')
    wrap.setAttribute('data-base-ui-inert', '')
    document.body.append(wrap)
    const fig = document.createElement('button')
    wrap.append(fig)
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openViewer(fig))
    act(() => result.current.closeViewer())
    expect(document.activeElement).toBe(fig)
  })

  it('keeps the calculator position across viewer open and close', () => {
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.moveCalculator({ x: 120, y: 80 }))
    act(() => result.current.openViewer(button()))
    act(() => result.current.closeViewer())
    expect(result.current.calculatorPos).toEqual({ x: 120, y: 80 })
  })

  describe('calculator close after the viewer closed', () => {
    function headerCalculator(parent: HTMLElement = document.body) {
      const b = document.createElement('button')
      b.setAttribute('data-testid', 'toolbox-calculator')
      b.setAttribute('data-calculator-toggle', '')
      parent.append(b)
      return b
    }

    function openFromViewerThenCloseViewer(
      result: { current: ReturnType<typeof useQuizTools> },
      viewerCalcButton: HTMLButtonElement,
    ) {
      act(() => result.current.openViewer(button()))
      act(() => result.current.openCalculator(viewerCalcButton))
      act(() => result.current.closeViewer())
    }

    it('focuses the header Calculator button when the viewer toolbar opener is gone', () => {
      const header = headerCalculator()
      const toolbarBtn = button()
      const { result } = renderHook(() => useQuizTools())
      openFromViewerThenCloseViewer(result, toolbarBtn)
      toolbarBtn.remove()
      act(() => result.current.closeCalculator())
      expect(document.activeElement).toBe(header)
    })

    it.each([
      ['aria-hidden', 'aria-hidden', 'true'],
      ['data-base-ui-inert', 'data-base-ui-inert', ''],
    ])('does not focus the header Calculator button under a %s wrapper', (_n, attr, val) => {
      const wrap = document.createElement('div')
      document.body.append(wrap)
      const header = headerCalculator(wrap)
      const other = button()
      const toolbarBtn = button()
      const { result } = renderHook(() => useQuizTools())
      openFromViewerThenCloseViewer(result, toolbarBtn)
      toolbarBtn.remove()
      wrap.setAttribute(attr, val)
      other.focus()
      act(() => result.current.closeCalculator())
      expect(document.activeElement).not.toBe(header)
      expect(document.activeElement).toBe(other)
    })

    it('focuses the viewer toolbar Calculator button when the opener and the header are unreachable', () => {
      const wrap = document.createElement('div')
      wrap.setAttribute('aria-hidden', 'true')
      document.body.append(wrap)
      headerCalculator(wrap)
      const viewerBtn = document.createElement('button')
      viewerBtn.setAttribute('data-testid', 'viewer-calculator')
      viewerBtn.setAttribute('data-calculator-toggle', '')
      document.body.append(viewerBtn)
      const gone = button()
      const { result } = renderHook(() => useQuizTools())
      act(() => result.current.openCalculator(gone))
      gone.remove()
      act(() => result.current.closeCalculator())
      expect(document.activeElement).toBe(viewerBtn)
    })

    it('does not focus the header Calculator button when it sits under an inert subtree', () => {
      const wrap = document.createElement('div')
      document.body.append(wrap)
      const header = headerCalculator(wrap)
      const other = button()
      other.focus()
      const toolbarBtn = button()
      const { result } = renderHook(() => useQuizTools())
      openFromViewerThenCloseViewer(result, toolbarBtn)
      toolbarBtn.remove()
      wrap.setAttribute('inert', '')
      other.focus()
      act(() => result.current.closeCalculator())
      expect(document.activeElement).not.toBe(header)
      expect(document.activeElement).toBe(other)
    })
  })

  describe('focus on calculator mount', () => {
    it('asks for focus once after the user opens the calculator', () => {
      const { result } = renderHook(() => useQuizTools())
      act(() => result.current.openCalculator())
      expect(result.current.consumeFocusOnMount()).toBe(true)
      expect(result.current.consumeFocusOnMount()).toBe(false)
    })

    it('does not ask for focus when the calculator was never opened', () => {
      const { result } = renderHook(() => useQuizTools())
      expect(result.current.consumeFocusOnMount()).toBe(false)
    })

    it('does not ask for focus when the viewer opens or closes with the calculator open', () => {
      const { result } = renderHook(() => useQuizTools())
      act(() => result.current.openCalculator())
      result.current.consumeFocusOnMount()
      act(() => result.current.openViewer(button()))
      expect(result.current.consumeFocusOnMount()).toBe(false)
      act(() => result.current.closeViewer())
      expect(result.current.consumeFocusOnMount()).toBe(false)
    })
  })
})
