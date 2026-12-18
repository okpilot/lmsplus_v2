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

const BODY = '<button id="ctl">Next</button><button id="opt" data-answer-option>A</button>'
const get = (id: string) => document.getElementById(id) as HTMLElement

describe('useQuizKeyboard with a focused control', () => {
  it('does not confirm when Enter is pressed on a button that is not an option', () => {
    document.body.innerHTML = BODY
    const o = opts()
    renderHook(() => useQuizKeyboard(o))
    press('ArrowDown', document.body)
    press('Enter', get('ctl'))
    expect(o.onConfirm).not.toHaveBeenCalled()
  })

  it('confirms the highlighted option when Enter is pressed on an option button', () => {
    document.body.innerHTML = BODY
    const o = opts()
    renderHook(() => useQuizKeyboard(o))
    press('ArrowDown', document.body)
    press('Enter', get('opt'))
    expect(o.onConfirm).toHaveBeenCalledWith('a')
  })

  it('blurs a focused control on ArrowDown so Enter then confirms the highlight', () => {
    document.body.innerHTML = BODY
    const o = opts()
    renderHook(() => useQuizKeyboard(o))
    get('ctl').focus()
    expect(document.activeElement).toBe(get('ctl'))
    press('ArrowDown', get('ctl'))
    expect(document.activeElement).not.toBe(get('ctl'))
    press('Enter', document.body)
    expect(o.onConfirm).toHaveBeenCalledWith('a')
  })

  it('blurs a focused control on ArrowUp', () => {
    document.body.innerHTML = BODY
    const o = opts()
    renderHook(() => useQuizKeyboard(o))
    get('ctl').focus()
    press('ArrowUp', get('ctl'))
    expect(document.activeElement).not.toBe(get('ctl'))
  })

  it('keeps focus on an option button when an arrow is pressed on it', () => {
    document.body.innerHTML = BODY
    const o = opts()
    renderHook(() => useQuizKeyboard(o))
    get('opt').focus()
    press('ArrowDown', get('opt'))
    expect(document.activeElement).toBe(get('opt'))
  })
})

describe('useQuizKeyboard — change a confirmed answer', () => {
  it('forgets an old highlight when a change opens, so Enter confirms nothing', () => {
    document.body.innerHTML = BODY
    const o = opts()
    const { rerender } = renderHook((p: Opts & { changeCount?: number }) => useQuizKeyboard(p), {
      initialProps: { ...o, changeCount: 0 },
    })
    press('ArrowDown', document.body)
    rerender({ ...o, changeCount: 1 })
    press('Enter', get('opt'))
    expect(o.onConfirm).not.toHaveBeenCalled()
  })
})
