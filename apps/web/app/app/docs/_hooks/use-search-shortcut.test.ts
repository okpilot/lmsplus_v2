import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useSearchShortcut } from './use-search-shortcut'

function press(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  window.dispatchEvent(event)
  return event
}

describe('useSearchShortcut', () => {
  it('calls back and cancels the default on Ctrl+K', () => {
    const onShortcut = vi.fn()
    renderHook(() => useSearchShortcut(onShortcut))
    const event = press({ key: 'k', ctrlKey: true })
    expect(onShortcut).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('calls back and cancels the default on Meta+K', () => {
    const onShortcut = vi.fn()
    renderHook(() => useSearchShortcut(onShortcut))
    const event = press({ key: 'K', metaKey: true })
    expect(onShortcut).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('ignores a plain k and Ctrl with another key', () => {
    const onShortcut = vi.fn()
    renderHook(() => useSearchShortcut(onShortcut))
    const plain = press({ key: 'k' })
    press({ key: 'j', ctrlKey: true })
    expect(onShortcut).not.toHaveBeenCalled()
    expect(plain.defaultPrevented).toBe(false)
  })

  it('stops listening after unmount', () => {
    const onShortcut = vi.fn()
    const { unmount } = renderHook(() => useSearchShortcut(onShortcut))
    unmount()
    press({ key: 'k', ctrlKey: true })
    expect(onShortcut).not.toHaveBeenCalled()
  })
})
