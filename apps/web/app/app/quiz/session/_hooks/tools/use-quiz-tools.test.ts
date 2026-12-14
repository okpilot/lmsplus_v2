import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useQuizTools } from './use-quiz-tools'

afterEach(() => {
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

  it('returns focus to an explicitly passed opener that was not focused at open', () => {
    const opener = document.createElement('button')
    const other = document.createElement('button')
    document.body.append(opener, other)
    const { result } = renderHook(() => useQuizTools())
    other.focus()
    act(() => result.current.openCalculator(opener))
    act(() => result.current.closeCalculator())
    expect(result.current.calculatorOpen).toBe(false)
    expect(document.activeElement).toBe(opener)
  })

  it('falls back to a visible calculator toggle marked by its data attribute, skipping one in a hidden subtree', () => {
    const hiddenWrap = document.createElement('div')
    hiddenWrap.setAttribute('aria-hidden', 'true')
    const headerToggle = document.createElement('button')
    headerToggle.setAttribute('data-calculator-toggle', '')
    hiddenWrap.append(headerToggle)
    const viewerToggle = document.createElement('button')
    viewerToggle.setAttribute('data-calculator-toggle', '')
    document.body.append(hiddenWrap, viewerToggle)
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openCalculator())
    act(() => result.current.closeCalculator())
    expect(document.activeElement).toBe(viewerToggle)
  })
})

describe('useQuizTools question card', () => {
  it('starts with the card expanded and unplaced', () => {
    const { result } = renderHook(() => useQuizTools())
    expect(result.current.card.minimised).toBe(false)
    expect(result.current.card.pos).toBeUndefined()
  })

  it('keeps card minimised, shown state and position after they are set', () => {
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.setCardMinimised(true))
    act(() => result.current.setCardOpen(false))
    act(() => result.current.moveCard({ x: 12, y: 34 }))
    expect(result.current.card).toEqual({ minimised: true, open: false, pos: { x: 12, y: 34 } })
  })
})

describe('useQuizTools marks', () => {
  const line = {
    colour: 'red',
    kind: 'line',
    a: { x: 0.1, y: 0.1 },
    b: { x: 0.9, y: 0.9 },
  } as const

  it('keeps the marks of each question across viewer close, reopen and question change', () => {
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openViewer())
    act(() => result.current.addMark('q1', line))
    act(() => result.current.closeViewer())
    act(() => result.current.openViewer())
    expect(result.current.figures.q1?.marks).toHaveLength(1)
    expect(result.current.figures.q2).toBeUndefined()
  })

  it('undoes, redoes and clears the marks of one question', () => {
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openViewer())
    act(() => result.current.addMark('q1', line))
    act(() => result.current.addMark('q1', line))
    act(() => result.current.undoMarks('q1'))
    expect(result.current.figures.q1?.marks).toHaveLength(1)
    act(() => result.current.redoMarks('q1'))
    expect(result.current.figures.q1?.marks).toHaveLength(2)
    act(() => result.current.clearMarks('q1'))
    expect(result.current.figures.q1?.marks).toEqual([])
  })

  it('restores the cleared marks of one question with undo', () => {
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openViewer())
    act(() => result.current.addMark('q1', line))
    act(() => result.current.addMark('q1', line))
    act(() => result.current.clearMarks('q1'))
    act(() => result.current.undoMarks('q1'))
    expect(result.current.figures.q1?.marks.map((m) => m.id)).toEqual([1, 2])
  })

  it('turns Draw on and off and drops it when the viewer closes, keeping the ink choice', () => {
    const { result } = renderHook(() => useQuizTools())
    act(() => result.current.openViewer())
    act(() => result.current.setDraw(true))
    act(() => result.current.setInk({ colour: 'blue', shape: 'ellipse' }))
    expect(result.current.draw).toBe(true)
    act(() => result.current.closeViewer())
    act(() => result.current.openViewer())
    expect(result.current.draw).toBe(false)
    expect(result.current.ink).toEqual({ colour: 'blue', shape: 'ellipse' })
  })
})
