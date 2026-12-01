import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useRecordAction } from './use-record-action'

describe('useRecordAction (A39)', () => {
  it('passes the run input to call', async () => {
    const call = vi.fn().mockResolvedValue({ success: true })
    const { result } = renderHook(() => useRecordAction<{ text: string }>(call))
    await act(() => result.current.run({ text: 'hi' }))
    expect(call).toHaveBeenCalledWith({ text: 'hi' })
    expect(result.current.error).toBeNull()
    expect(result.current.pending).toBe(false)
  })

  it('supports the void closure form (delete)', async () => {
    const call = vi.fn().mockResolvedValue({ success: true })
    const { result } = renderHook(() => useRecordAction(call))
    await act(() => result.current.run())
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('sets error from a failed result', async () => {
    const call = vi.fn().mockResolvedValue({ success: false, error: 'Nope' })
    const { result } = renderHook(() => useRecordAction(call))
    await act(() => result.current.run())
    expect(result.current.error).toBe('Nope')
  })

  it('clears a previous error on a later success', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'Nope' })
      .mockResolvedValueOnce({ success: true })
    const { result } = renderHook(() => useRecordAction(call))
    await act(() => result.current.run())
    await act(() => result.current.run())
    expect(result.current.error).toBeNull()
  })

  it('ignores a second run while one is in flight', async () => {
    let resolve: (v: { success: true }) => void = () => {}
    const call = vi.fn().mockReturnValue(
      new Promise((r) => {
        resolve = r
      }),
    )
    const { result } = renderHook(() => useRecordAction(call))
    let first: Promise<void> = Promise.resolve()
    act(() => {
      first = result.current.run()
    })
    expect(result.current.pending).toBe(true)
    await act(() => result.current.run())
    expect(call).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolve({ success: true })
      await first
    })
    expect(result.current.pending).toBe(false)
  })

  it('maps a rejection to "Service error. Please try again."', async () => {
    const call = vi.fn().mockRejectedValue(new Error('boom'))
    const { result } = renderHook(() => useRecordAction(call))
    await act(() => result.current.run())
    expect(result.current.error).toBe('Service error. Please try again.')
    expect(result.current.pending).toBe(false)
  })

  it('reset clears the error', async () => {
    const call = vi.fn().mockResolvedValue({ success: false, error: 'Nope' })
    const { result } = renderHook(() => useRecordAction(call))
    await act(() => result.current.run())
    act(() => result.current.reset())
    expect(result.current.error).toBeNull()
  })

  it('drops the result of a run that was reset while in flight', async () => {
    let resolve: (v: { success: false; error: string }) => void = () => {}
    const call = vi.fn().mockReturnValue(
      new Promise((r) => {
        resolve = r
      }),
    )
    const { result } = renderHook(() => useRecordAction(call))
    let p: Promise<void> = Promise.resolve()
    act(() => {
      p = result.current.run()
    })
    act(() => result.current.reset())
    await act(async () => {
      resolve({ success: false, error: 'late' })
      await p
    })
    expect(result.current.error).toBeNull()
  })

  it('logs a rejected call', async () => {
    const boom = new Error('boom')
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const call = vi.fn().mockRejectedValue(boom)
    const { result } = renderHook(() => useRecordAction(call))
    await act(() => result.current.run())
    expect(spy).toHaveBeenCalledWith('[useRecordAction] action failed:', boom)
    expect(result.current.error).toBe('Service error. Please try again.')
    spy.mockRestore()
  })
})
