import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useConfirmAction } from './use-confirm-action'

describe('useConfirmAction', () => {
  it('success dismisses', async () => {
    const call = vi.fn().mockResolvedValue({ success: true })
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('start'))
    await act(() => result.current.run('start'))
    expect(call).toHaveBeenCalledWith('start')
    expect(result.current.confirm).toBeNull()
    expect(result.current.error).toBeNull()
  })

  it('failure sets error and keeps open', async () => {
    const call = vi.fn().mockResolvedValue({ success: false, error: 'Nope' })
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('close'))
    await act(() => result.current.run('close'))
    expect(result.current.error).toBe('Nope')
    expect(result.current.confirm).toBe('close')
    expect(result.current.pending).toBe(false)
  })

  it('rejection sets the service error', async () => {
    const call = vi.fn().mockRejectedValue(new Error('boom'))
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('start'))
    await act(() => result.current.run('start'))
    expect(result.current.error).toBe('Service error. Please try again.')
    expect(result.current.confirm).toBe('start')
  })

  it('dismiss clears error and confirm', async () => {
    const call = vi.fn().mockResolvedValue({ success: false, error: 'Nope' })
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('start'))
    await act(() => result.current.run('start'))
    act(() => result.current.dismiss())
    expect(result.current.error).toBeNull()
    expect(result.current.confirm).toBeNull()
  })

  it('open clears a previous error', async () => {
    const call = vi.fn().mockResolvedValue({ success: false, error: 'Nope' })
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('start'))
    await act(() => result.current.run('start'))
    expect(result.current.error).toBe('Nope')
    act(() => result.current.open('close'))
    expect(result.current.error).toBeNull()
    expect(result.current.confirm).toBe('close')
  })

  it('pending is true during the call', async () => {
    let finish: (v: { success: true }) => void = () => {}
    const call = vi.fn().mockReturnValue(new Promise((r) => (finish = r)))
    const { result } = renderHook(() => useConfirmAction(call))
    let p: Promise<void> = Promise.resolve()
    act(() => {
      p = result.current.run('start')
    })
    expect(result.current.pending).toBe(true)
    await act(async () => {
      finish({ success: true })
      await p
    })
    expect(result.current.pending).toBe(false)
  })

  it('run clears a previous error while the retry is pending', async () => {
    let finish: (v: { success: true }) => void = () => {}
    const call = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'Nope' })
      .mockReturnValueOnce(new Promise((r) => (finish = r)))
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('start'))
    await act(() => result.current.run('start'))
    expect(result.current.error).toBe('Nope')
    let p: Promise<void> = Promise.resolve()
    act(() => {
      p = result.current.run('start')
    })
    expect(result.current.error).toBeNull()
    expect(result.current.pending).toBe(true)
    await act(async () => {
      finish({ success: true })
      await p
    })
  })

  it('open is a no-op while a call is pending; dismiss closes and blocks a second run', async () => {
    let resolve: (v: { success: true }) => void = () => {}
    const call = vi.fn(() => new Promise<{ success: true }>((r) => (resolve = r)))
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('start'))
    let done: Promise<void> = Promise.resolve()
    act(() => {
      done = result.current.run('start')
    })
    act(() => result.current.open('close'))
    expect(result.current.confirm).toBe('start')
    act(() => result.current.dismiss())
    expect(result.current.confirm).toBeNull()
    await act(() => result.current.run('start'))
    expect(call).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolve({ success: true })
      await done
    })
    expect(result.current.confirm).toBeNull()
    expect(result.current.pending).toBe(false)
  })

  it('a failure arriving after dismiss leaves the dialog closed with no error', async () => {
    let resolve: (v: { success: false; error: string }) => void = () => {}
    const call = vi.fn(() => new Promise<{ success: false; error: string }>((r) => (resolve = r)))
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('start'))
    let done: Promise<void> = Promise.resolve()
    act(() => {
      done = result.current.run('start')
    })
    act(() => result.current.dismiss())
    await act(async () => {
      resolve({ success: false, error: 'Nope' })
      await done
    })
    expect(result.current.confirm).toBeNull()
    expect(result.current.error).toBeNull()
  })

  it('a rejection arriving after dismiss sets no error', async () => {
    let reject: (e: Error) => void = () => {}
    const call = vi.fn(() => new Promise<{ success: true }>((_, r) => (reject = r)))
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('start'))
    let done: Promise<void> = Promise.resolve()
    act(() => {
      done = result.current.run('start')
    })
    act(() => result.current.dismiss())
    await act(async () => {
      reject(new Error('boom'))
      await done
    })
    expect(result.current.error).toBeNull()
    expect(result.current.confirm).toBeNull()
  })

  it('a second run in the same tick does not call the action again', async () => {
    let finish: (v: { success: true }) => void = () => {}
    const call = vi.fn().mockReturnValue(new Promise((r) => (finish = r)))
    const { result } = renderHook(() => useConfirmAction(call))
    let a: Promise<void> = Promise.resolve()
    let b: Promise<void> = Promise.resolve()
    act(() => {
      a = result.current.run('start')
      b = result.current.run('start')
    })
    expect(call).toHaveBeenCalledTimes(1)
    await act(async () => {
      finish({ success: true })
      await Promise.all([a, b])
    })
  })
})
