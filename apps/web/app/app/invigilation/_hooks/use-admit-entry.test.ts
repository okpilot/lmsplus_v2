import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAdmit = vi.hoisted(() => vi.fn())
vi.mock('../actions/admit-entry', () => ({ admitEntry: mockAdmit }))

import { useAdmitEntry } from './use-admit-entry'

const ARGS = { entryId: 'e-1', sittingId: 's-1' }

beforeEach(() => vi.resetAllMocks())

describe('useAdmitEntry', () => {
  it('success clears the error and calls the action with ids', async () => {
    mockAdmit.mockResolvedValue({ success: true })
    const onError = vi.fn()
    const { result } = renderHook(() => useAdmitEntry({ ...ARGS, onError }))
    await act(() => result.current.admit())
    expect(mockAdmit).toHaveBeenCalledWith(ARGS)
    expect(onError).toHaveBeenCalledWith(null)
    expect(result.current.pending).toBe(false)
  })

  it('failure reports the message', async () => {
    mockAdmit.mockResolvedValue({ success: false, error: 'Nope' })
    const onError = vi.fn()
    const { result } = renderHook(() => useAdmitEntry({ ...ARGS, onError }))
    await act(() => result.current.admit())
    expect(onError).toHaveBeenCalledWith('Nope')
  })

  it('rejection reports the service error', async () => {
    mockAdmit.mockRejectedValue(new Error('boom'))
    const onError = vi.fn()
    const { result } = renderHook(() => useAdmitEntry({ ...ARGS, onError }))
    await act(() => result.current.admit())
    expect(onError).toHaveBeenCalledWith('Service error. Please try again.')
    expect(result.current.pending).toBe(false)
  })

  it('is pending while in flight and ignores a second call', async () => {
    let release: (v: { success: true }) => void = () => {}
    mockAdmit.mockReturnValue(new Promise((r) => (release = r)))
    const { result } = renderHook(() => useAdmitEntry({ ...ARGS, onError: vi.fn() }))
    let first: Promise<void> = Promise.resolve()
    act(() => {
      first = result.current.admit()
    })
    expect(result.current.pending).toBe(true)
    await act(() => result.current.admit())
    expect(mockAdmit).toHaveBeenCalledTimes(1)
    await act(async () => {
      release({ success: true })
      await first
    })
    expect(result.current.pending).toBe(false)
  })
})
