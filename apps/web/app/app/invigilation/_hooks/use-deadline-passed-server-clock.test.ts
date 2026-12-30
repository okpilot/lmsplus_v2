// The real clock of the server is used here: only `fetch` is faked.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The device is 5 minutes slow.
const SLOW = 5 * 60_000
const net = { down: false }
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const serverTime = () => Date.now() + SLOW

beforeEach(() => {
  vi.useFakeTimers()
  net.down = false
  vi.stubGlobal('fetch', async () => {
    if (net.down) throw new TypeError('Failed to fetch')
    return { ok: true, status: 200, json: async () => ({ version: null, now: serverTime() }) }
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** The clock keeps its last answer for the whole app, so each test loads its own. */
async function mount(deadlineMs: number) {
  vi.resetModules()
  const { useDeadlinePassed } = await import('./use-deadline-passed')
  return renderHook(() => useDeadlinePassed(deadlineMs))
}

describe('the end of an exam on the staff screen', () => {
  it('is not passed before the server answered, so that "Extend time" stays', async () => {
    net.down = true
    const { result } = await mount(Date.now() - 60_000)
    await pass(5_000)
    expect(result.current).toBe(false)
  })

  it('passes by the clock of the server on a device that is 5 minutes slow', async () => {
    const { result } = await mount(serverTime() + 3_000)
    await pass(100)
    expect(result.current).toBe(false)
    await pass(4_000)
    expect(result.current).toBe(true)
  })
})
