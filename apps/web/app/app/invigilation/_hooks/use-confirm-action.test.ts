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

  it('a failure resolving after dismiss leaves error null', async () => {
    let finish: (v: { success: false; error: string }) => void = () => {}
    const call = vi.fn().mockReturnValue(new Promise((r) => (finish = r)))
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('start'))
    let p: Promise<void> = Promise.resolve()
    act(() => {
      p = result.current.run('start')
    })
    act(() => result.current.dismiss())
    await act(async () => {
      finish({ success: false, error: 'Late' })
      await p
    })
    expect(result.current.error).toBeNull()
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

  it('a success resolving after a newer dialog opened keeps that dialog', async () => {
    let finish: (v: { success: true }) => void = () => {}
    const call = vi.fn().mockReturnValue(new Promise((r) => (finish = r)))
    const { result } = renderHook(() => useConfirmAction(call))
    act(() => result.current.open('start'))
    let p: Promise<void> = Promise.resolve()
    act(() => {
      p = result.current.run('start')
    })
    act(() => result.current.open('close'))
    await act(async () => {
      finish({ success: true })
      await p
    })
    expect(result.current.confirm).toBe('close')
  })
})
