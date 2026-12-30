// The real clock of the server is used here: only `fetch` is faked.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The device is 5 minutes slow.
const SLOW = 5 * 60_000
const NOW = Date.parse('2026-10-01T12:00:00.000Z')
const net = { down: false }
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const serverTime = () => Date.now() + SLOW

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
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
async function mount(startedAt: string | undefined) {
  vi.resetModules()
  const { useQuizTimer } = await import('./use-quiz-timer')
  const setShow = vi.fn()
  const hook = renderHook(
    (p: { limit: number }) => useQuizTimer(startedAt, setShow, p.limit, false),
    { initialProps: { limit: 600 } },
  )
  return { setShow, ...hook }
}

describe('the start of the quiz timer', () => {
  it('is the start that the server stored', async () => {
    const { result } = await mount(new Date(NOW).toISOString())
    expect(result.current.timerStart).toBe(NOW)
  })

  it.each([
    ['missing', undefined],
    ['not a date', 'not-a-real-date'],
  ])(
    'that is %s is unknown until the server answers, then stays the first answer',
    async (_n, s) => {
      net.down = true
      const { result } = await mount(s)
      await pass(3_000)
      expect(result.current.timerStart).toBeNull()

      net.down = false
      await pass(2_000)
      const first = result.current.timerStart as number
      expect(first).toBeGreaterThanOrEqual(NOW + SLOW + 3_000)
      expect(first).toBeLessThanOrEqual(serverTime())
      await pass(40_000)
      expect(result.current.timerStart).toBe(first)
    },
  )
})

describe('a session without a start that opens with an old answer in memory', () => {
  it.each([
    ['that corrects the clock: the device slept and its stopwatch stood still', 3_600_000],
    ['that leaves the clock as it is', 0],
  ])('counts from the first answer after it opened, %s', async (_name, slept) => {
    vi.resetModules()
    const { useServerNow } = await import('@/lib/server-clock')
    const earlier = renderHook(() => useServerNow())
    await pass()
    expect(earlier.result.current).toBe(serverTime())
    earlier.unmount()
    net.down = true
    vi.setSystemTime(NOW + slept)
    const { useQuizTimer } = await import('./use-quiz-timer')
    const { result } = renderHook(() => useQuizTimer(undefined, vi.fn(), 600, false))
    await pass(1_000)
    expect(result.current.timerStart).toBeNull()

    net.down = false
    await pass(1_000)
    expect(result.current.timerStart).toBe(serverTime())
  })
})

describe('extra time and the clock of the server', () => {
  it('keeps the expired dialog when the new end is past for the server but not for the device', async () => {
    // 1000 s ago for the server, 700 s ago for the slow device.
    const { result, rerender, setShow } = await mount(
      new Date(serverTime() - 1_000_000).toISOString(),
    )
    await pass()
    act(() => result.current.handleTimeExpired())
    setShow.mockClear()

    rerender({ limit: 900 })

    expect(result.current.timeExpired).toBe(true)
    expect(setShow).not.toHaveBeenCalled()
  })
})
