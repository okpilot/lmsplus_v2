import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useActiveSection } from './use-active-section'

function addSection(id: string, top: number) {
  const el = document.createElement('section')
  el.id = id
  el.getBoundingClientRect = () => ({ top }) as DOMRect
  document.body.append(el)
}

beforeEach(() => {
  document.body.replaceChildren()
})

afterEach(() => {
  window.scrollY = 0
})

describe('useActiveSection', () => {
  it('returns the last section that reached the top line', () => {
    addSection('a', -300)
    addSection('b', -10)
    addSection('c', 400)
    const { result } = renderHook(() => useActiveSection(['a', 'b', 'c']))
    expect(result.current).toBe('b')
  })

  it('returns the first section before any section reached the top', () => {
    addSection('a', 200)
    addSection('b', 600)
    const { result } = renderHook(() => useActiveSection(['a', 'b']))
    expect(result.current).toBe('a')
  })

  it('updates on scroll', () => {
    addSection('a', 0)
    addSection('b', 500)
    const { result } = renderHook(() => useActiveSection(['a', 'b']))
    expect(result.current).toBe('a')
    document.getElementById('b')!.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
    act(() => {
      window.dispatchEvent(new Event('scroll'))
    })
    expect(result.current).toBe('b')
  })

  it('returns the first id when no section is in the page', () => {
    const { result } = renderHook(() => useActiveSection(['x', 'y']))
    expect(result.current).toBe('x')
  })

  it('returns undefined for an empty list', () => {
    const { result } = renderHook(() => useActiveSection([]))
    expect(result.current).toBeUndefined()
  })

  it('stops listening to scroll after unmount', () => {
    addSection('a', 0)
    addSection('b', 500)
    const { result, unmount } = renderHook(() => useActiveSection(['a', 'b']))
    unmount()
    document.getElementById('b')!.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
    window.dispatchEvent(new Event('scroll'))
    expect(result.current).toBe('a')
  })
})
