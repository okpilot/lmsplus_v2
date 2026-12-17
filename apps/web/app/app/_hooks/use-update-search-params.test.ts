import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockReplace = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace }),
  usePathname: () => '/app/admin/dashboard',
}))

import { useUpdateSearchParams } from './use-update-search-params'

describe('useUpdateSearchParams', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    Object.defineProperty(window, 'location', {
      value: { search: '' },
      writable: true,
    })
  })

  it('sets a param and calls router.replace with pathname', () => {
    const { result } = renderHook(() => useUpdateSearchParams())
    act(() => result.current({ page: '2' }))
    expect(mockReplace).toHaveBeenCalledWith('/app/admin/dashboard?page=2')
  })

  it('deletes a param when value is null', () => {
    Object.defineProperty(window, 'location', {
      value: { search: '?page=3&sort=name' },
      writable: true,
    })
    const { result } = renderHook(() => useUpdateSearchParams())
    act(() => result.current({ page: null }))
    expect(mockReplace).toHaveBeenCalledWith('/app/admin/dashboard?sort=name')
  })

  it('omits trailing ? when all params are deleted', () => {
    Object.defineProperty(window, 'location', {
      value: { search: '?page=2' },
      writable: true,
    })
    const { result } = renderHook(() => useUpdateSearchParams())
    act(() => result.current({ page: null }))
    expect(mockReplace).toHaveBeenCalledWith('/app/admin/dashboard')
  })

  it('reads from window.location.search at call time, not render time', () => {
    Object.defineProperty(window, 'location', {
      value: { search: '' },
      writable: true,
    })
    const { result } = renderHook(() => useUpdateSearchParams())

    // Simulate another component updating the URL between renders
    Object.defineProperty(window, 'location', {
      value: { search: '?range=7d' },
      writable: true,
    })

    act(() => result.current({ status: 'active' }))
    // Should include range=7d from the live URL, not lose it
    expect(mockReplace).toHaveBeenCalledWith('/app/admin/dashboard?range=7d&status=active')
  })

  it('handles multiple updates in a single call', () => {
    const { result } = renderHook(() => useUpdateSearchParams())
    act(() => result.current({ sort: 'name', dir: 'asc', page: null }))
    expect(mockReplace).toHaveBeenCalledWith('/app/admin/dashboard?sort=name&dir=asc')
  })

  describe('while a navigation is in flight (router.replace never commits)', () => {
    let replaceState: ReturnType<typeof vi.fn>

    beforeEach(() => {
      // A real browser: replaceState makes the new URL current at once.
      replaceState = vi.fn((_state: unknown, _title: string, url: string) => {
        Object.defineProperty(window, 'location', {
          value: { search: url.includes('?') ? url.slice(url.indexOf('?')) : '' },
          writable: true,
        })
      })
      Object.defineProperty(window, 'history', {
        value: { state: { __NA: true }, replaceState },
        writable: true,
        configurable: true,
      })
    })

    it('writes the new URL to history with a client-navigation marker before router.replace', () => {
      const order: string[] = []
      replaceState.mockImplementation(() => order.push('history'))
      mockReplace.mockImplementation(() => order.push('router'))
      const { result } = renderHook(() => useUpdateSearchParams())
      act(() => result.current({ q: 'abc' }))
      expect(replaceState).toHaveBeenCalledWith({ _N: true }, '', '/app/admin/dashboard?q=abc')
      expect(mockReplace).toHaveBeenCalledWith('/app/admin/dashboard?q=abc')
      expect(order).toEqual(['history', 'router'])
    })

    it('does not copy the old router tree or the app-navigation flag into the pre-written entry', () => {
      window.history.state.__PRIVATE_NEXTJS_INTERNALS_TREE = ['old-tree']
      const { result } = renderHook(() => useUpdateSearchParams())
      act(() => result.current({ q: 'abc' }))
      const written = replaceState.mock.calls[0]?.[0] as Record<string, unknown>
      expect(written).toEqual({ _N: true })
      expect(Object.keys(written)).not.toContain('__NA')
      expect(Object.keys(written)).not.toContain('__PRIVATE_NEXTJS_INTERNALS_TREE')
    })

    it('keeps the first update params in the second update', () => {
      const { result } = renderHook(() => useUpdateSearchParams())
      act(() => result.current({ q: 'abc' }))
      act(() => result.current({ subject: 's1' }))
      expect(mockReplace).toHaveBeenLastCalledWith('/app/admin/dashboard?q=abc&subject=s1')
    })

    it('keeps the first instance params when a second instance updates', () => {
      const first = renderHook(() => useUpdateSearchParams())
      const second = renderHook(() => useUpdateSearchParams())
      act(() => first.result.current({ q: 'abc' }))
      act(() => second.result.current({ tab: 'codes' }))
      expect(mockReplace).toHaveBeenLastCalledWith('/app/admin/dashboard?q=abc&tab=codes')
    })
  })
})
