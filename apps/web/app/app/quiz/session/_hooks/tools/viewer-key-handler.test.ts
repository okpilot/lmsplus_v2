import type { KeyboardEvent } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { viewerKeyHandler } from './viewer-key-handler'

const o = { draw: false, setDraw: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn() }
type Init = Partial<{
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  repeat: boolean
  isComposing: boolean
  target: EventTarget
}>

function press(init: Init) {
  const preventDefault = vi.fn()
  const e = {
    key: 'd',
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    target: document.body,
    ...init,
    nativeEvent: { isComposing: init.isComposing ?? false },
    preventDefault,
  } as unknown as KeyboardEvent<HTMLElement>
  viewerKeyHandler(o)(e)
  return preventDefault
}

describe('viewerKeyHandler', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    o.draw = false
  })

  it('toggles draw with D and swallows the key', () => {
    const pd = press({ key: 'D' })
    expect(o.setDraw).toHaveBeenCalledWith(true)
    expect(pd).toHaveBeenCalled()
  })

  it('turns draw off with D while it is on', () => {
    o.draw = true
    press({ key: 'd' })
    expect(o.setDraw).toHaveBeenCalledWith(false)
  })

  it('does not toggle on a held D but still swallows it', () => {
    const pd = press({ key: 'd', repeat: true })
    expect(o.setDraw).not.toHaveBeenCalled()
    expect(pd).toHaveBeenCalled()
  })

  it('leaves Ctrl+D to the browser', () => {
    const pd = press({ key: 'd', ctrlKey: true })
    expect(o.setDraw).not.toHaveBeenCalled()
    expect(pd).not.toHaveBeenCalled()
  })

  it('undoes on Ctrl+Z and Cmd+Z', () => {
    press({ key: 'z', ctrlKey: true })
    press({ key: 'z', metaKey: true })
    expect(o.onUndo).toHaveBeenCalledTimes(2)
    expect(o.onRedo).not.toHaveBeenCalled()
  })

  it('redoes on Ctrl+Shift+Z', () => {
    press({ key: 'Z', ctrlKey: true, shiftKey: true })
    expect(o.onRedo).toHaveBeenCalledTimes(1)
    expect(o.onUndo).not.toHaveBeenCalled()
  })

  it('ignores plain Z and other keys without swallowing them', () => {
    expect(press({ key: 'z' })).not.toHaveBeenCalled()
    expect(press({ key: 'x' })).not.toHaveBeenCalled()
    expect(o.onUndo).not.toHaveBeenCalled()
  })

  it('ignores Alt combinations and IME composition', () => {
    press({ key: 'd', altKey: true })
    press({ key: 'd', isComposing: true })
    expect(o.setDraw).not.toHaveBeenCalled()
  })

  it('ignores keys typed in a text field', () => {
    press({ key: 'd', target: document.createElement('input') })
    expect(o.setDraw).not.toHaveBeenCalled()
  })

  it('ignores keys from inside a tool window', () => {
    const tool = document.createElement('div')
    tool.setAttribute('data-quiz-tool', '')
    const btn = document.createElement('button')
    tool.appendChild(btn)
    press({ key: 'z', ctrlKey: true, target: btn })
    expect(o.onUndo).not.toHaveBeenCalled()
  })
})
