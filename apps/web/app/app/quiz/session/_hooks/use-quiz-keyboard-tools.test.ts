import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useQuizKeyboard } from './use-quiz-keyboard'

type Opts = Parameters<typeof useQuizKeyboard>[0]

function opts(): Opts {
  return {
    optionIds: ['a', 'b'],
    currentIndex: 0,
    isExam: false,
    onNavigate: vi.fn(),
    onConfirm: vi.fn(),
    onTab: vi.fn(),
  }
}

function press(key: string, target: Element) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true })
  Object.defineProperty(event, 'target', { value: target })
  act(() => {
    window.dispatchEvent(event)
  })
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('useQuizKeyboard with a tool window', () => {
  it('ignores arrows, Enter and tab letters typed inside a tool window', () => {
    document.body.innerHTML = '<div data-quiz-tool><button id="k">5</button></div>'
    const o = opts()
    renderHook(() => useQuizKeyboard(o))
    const inside = document.getElementById('k') as HTMLElement
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'Enter', 'q', 'e', 'c', 's']) {
      press(key, inside)
    }
    expect(o.onNavigate).not.toHaveBeenCalled()
    expect(o.onConfirm).not.toHaveBeenCalled()
    expect(o.onTab).not.toHaveBeenCalled()
  })

  it('still handles shortcuts typed outside a tool window', () => {
    document.body.innerHTML = '<div data-quiz-tool></div><button id="k">x</button>'
    const o = opts()
    renderHook(() => useQuizKeyboard(o))
    press('ArrowRight', document.getElementById('k') as HTMLElement)
    press('e', document.getElementById('k') as HTMLElement)
    expect(o.onNavigate).toHaveBeenCalledWith(1)
    expect(o.onTab).toHaveBeenCalledWith('explanation')
  })
})
