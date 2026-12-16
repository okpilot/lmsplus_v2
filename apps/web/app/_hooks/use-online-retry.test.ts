import { act, renderHook, waitFor } from '@testing-library/react'
import { startTransition } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useOnlineRetry } from './use-online-retry'

const mockFetch = vi.fn()

beforeEach(() => {
  mockFetch.mockReset()
  vi.stubGlobal('fetch', mockFetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function deferred() {
  let resolve!: (res: { ok: boolean }) => void
  const promise = new Promise<{ ok: boolean }>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('useOnlineRetry', () => {
  it('runs once and stays online when the version route answers', async () => {
    mockFetch.mockResolvedValue({ ok: true })
    const run = vi.fn()
    const { result } = renderHook(() => useOnlineRetry(run))

    await act(() => result.current.retry())

    expect(run).toHaveBeenCalledTimes(1)
    expect(result.current.offline).toBe(false)
    expect(result.current.pending).toBe(false)
  })

  it('checks the version route without cache and with a timeout', async () => {
    mockFetch.mockResolvedValue({ ok: true })
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
    const { result } = renderHook(() => useOnlineRetry(vi.fn()))

    await act(() => result.current.retry())

    expect(timeoutSpy).toHaveBeenCalledWith(15_000)
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/version',
      expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) }),
    )
  })

  it('does not run and reports offline when the fetch rejects', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    const run = vi.fn()
    const { result } = renderHook(() => useOnlineRetry(run))

    await act(() => result.current.retry())

    expect(run).not.toHaveBeenCalled()
    expect(result.current.offline).toBe(true)
    expect(result.current.pending).toBe(false)
  })

  it('does not run and reports offline when the check times out', async () => {
    mockFetch.mockRejectedValue(new DOMException('timed out', 'TimeoutError'))
    const run = vi.fn()
    const { result } = renderHook(() => useOnlineRetry(run))

    await act(() => result.current.retry())

    expect(run).not.toHaveBeenCalled()
    expect(result.current.offline).toBe(true)
  })

  it('does not run and reports offline when the answer is not OK', async () => {
    mockFetch.mockResolvedValue({ ok: false })
    const run = vi.fn()
    const { result } = renderHook(() => useOnlineRetry(run))

    await act(() => result.current.retry())

    expect(run).not.toHaveBeenCalled()
    expect(result.current.offline).toBe(true)
  })

  it('runs and clears offline on the next press once the network is back', async () => {
    mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    mockFetch.mockResolvedValueOnce({ ok: true })
    const run = vi.fn()
    const { result } = renderHook(() => useOnlineRetry(run))

    await act(() => result.current.retry())
    expect(result.current.offline).toBe(true)
    await act(() => result.current.retry())

    expect(run).toHaveBeenCalledTimes(1)
    expect(result.current.offline).toBe(false)
  })

  it('is pending while the check runs', async () => {
    const check = deferred()
    mockFetch.mockReturnValue(check.promise)
    const { result } = renderHook(() => useOnlineRetry(vi.fn()))

    let started!: Promise<void>
    act(() => {
      started = result.current.retry()
    })
    expect(result.current.pending).toBe(true)

    await act(async () => {
      check.resolve({ ok: true })
      await started
    })
    expect(result.current.pending).toBe(false)
  })

  it('stays pending until the run settles', async () => {
    mockFetch.mockResolvedValue({ ok: true })
    const refresh = deferred()
    const run = vi.fn(() => refresh.promise)
    const { result } = renderHook(() => useOnlineRetry(run))

    await act(() => result.current.retry())
    expect(result.current.pending).toBe(true)

    await act(async () => {
      refresh.resolve({ ok: true })
    })
    await waitFor(() => expect(result.current.pending).toBe(false))
  })

  it('starts one check when pressed again while the first is in progress', async () => {
    const check = deferred()
    mockFetch.mockReturnValue(check.promise)
    const run = vi.fn(() => startTransition(() => {}))
    const { result } = renderHook(() => useOnlineRetry(run))

    let first!: Promise<void>
    act(() => {
      first = result.current.retry()
      void result.current.retry()
    })
    await act(async () => {
      check.resolve({ ok: true })
      await first
    })

    await waitFor(() => expect(result.current.pending).toBe(false))
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledTimes(1)
  })
})
