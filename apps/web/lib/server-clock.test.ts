import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The server says 12:00:00 at the start of each test.
const SERVER = Date.parse('2026-10-01T12:00:00.000Z')
const DEVICE_WRONG = 5 * 60_000

const mockFetch = vi.fn()
type Clock = typeof import('./server-clock')

/** The store keeps the last answer for the whole app, so each test loads its own. */
async function loadClock(): Promise<Clock> {
  vi.resetModules()
  return import('./server-clock')
}

const answer = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
})
/** A server that answers `now` = its own time, `ms` after the question. */
function serverAnswersAfter(ms: number) {
  const startedAt = performance.now()
  const now = () => SERVER + (performance.now() - startedAt)
  mockFetch.mockImplementation(
    () =>
      new Promise((resolve) => {
        const sentAt = now()
        setTimeout(() => resolve(answer({ version: null, now: sentAt + ms / 2 })), ms)
      }),
  )
}
const hangs = () =>
  mockFetch.mockImplementation(
    (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        )
      }),
  )

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const setVisible = (visible: boolean) =>
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: visible ? 'visible' : 'hidden',
  })
const setHidden = (hidden: boolean) => {
  setVisible(!hidden)
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
}

async function use() {
  const clock = await loadClock()
  const hook = renderHook(() => clock.useServerNow())
  return { clock, ...hook }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(SERVER - DEVICE_WRONG)
  mockFetch.mockReset()
  vi.stubGlobal('fetch', mockFetch)
  setHidden(false)
  serverAnswersAfter(0)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the time of the server', () => {
  it('is unknown before the server answered', async () => {
    hangs()
    const { clock, result } = await use()
    await pass(1_000)
    expect(result.current).toBeNull()
    expect(clock.serverNow()).toBeNull()
  })

  it('is read from the version address', async () => {
    await use()
    await pass()
    expect(String(mockFetch.mock.calls[0]?.[0])).toContain('/api/version')
  })

  it('is not ahead of the server after an answer that took 6 s', async () => {
    mockFetch.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve(answer({ version: null, now: SERVER + 6_000 })), 6_000),
        ),
    )
    const { clock } = await use()
    await pass(6_000)
    expect(clock.serverNow()).toBe(SERVER + 6_000)
  })

  it.each([
    ['slow', -DEVICE_WRONG],
    ['fast', DEVICE_WRONG],
  ])('does not depend on a device clock that is 5 minutes %s', async (_name, wrong) => {
    vi.setSystemTime(SERVER + wrong)
    const { clock } = await use()
    await pass(3_000)
    expect(clock.serverNow()).toBe(SERVER + 3_000)
  })

  it('does not move when the device clock is changed', async () => {
    const { clock } = await use()
    await pass(2_000)
    vi.setSystemTime(SERVER + 60 * 60_000)
    await pass(2_000)
    expect(clock.serverNow()).toBe(SERVER + 4_000)
  })

  it('goes on second by second on the screen', async () => {
    const { result } = await use()
    await pass()
    await pass(5_000)
    expect(result.current).toBeGreaterThanOrEqual(SERVER + 4_000)
    expect(result.current).toBeLessThanOrEqual(SERVER + 5_000)
  })

  it.each([
    ['a refused request', () => answer({ version: null, now: SERVER }, 500)],
    ['no time in the answer', () => answer({ version: null })],
    ['a time that is a text', () => answer({ version: null, now: String(SERVER) })],
    ['a time that is null', () => answer({ version: null, now: null })],
    ['a time that is not finite', () => answer({ version: null, now: Number.POSITIVE_INFINITY })],
    ['no network', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('stays unknown after %s and is asked for again within 2 s', async (_name, bad) => {
    mockFetch.mockImplementationOnce(async () => bad())
    const { clock } = await use()
    await pass(1_900)
    expect(clock.serverNow()).toBeNull()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    // The fake timer gives the answer 1 ms after the question.
    await pass(101)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(clock.serverNow()).toBe(SERVER + 2_000)
  })

  it('is asked for once at a time, and a request with no answer ends after 8 s', async () => {
    hangs()
    const { clock } = await use()
    clock.askServerNow().catch(() => {})
    await pass(7_999)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const signal = mockFetch.mock.calls[0]?.[1].signal as AbortSignal
    expect(signal.aborted).toBe(false)
    await pass(1)
    expect(signal.aborted).toBe(true)
    await pass(2_000)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('is asked for again every 30 s after the first answer, and not after the screen closed', async () => {
    const { unmount } = await use()
    await pass(29_999)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    await pass(1)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    await pass(30_000)
    expect(mockFetch).toHaveBeenCalledTimes(3)
    unmount()
    await pass(120_000)
    expect(mockFetch).toHaveBeenCalledTimes(3)
  })

  it('is asked for again 2 s after a failed question, also with an old answer', async () => {
    await use()
    await pass()
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    await pass(30_000)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    await pass(1_999)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    await pass(1)
    expect(mockFetch).toHaveBeenCalledTimes(3)
  })

  it('does not show the old time first on the next screen', async () => {
    const { clock, unmount } = await use()
    await pass(1_000)
    unmount()
    await pass(60_000)
    const shown: (number | null)[] = []
    renderHook(() => shown.push(clock.useServerNow()))
    expect(shown[0]).toBeNull()
    expect(shown.at(-1)).toBe(SERVER + 61_000)
  })

  it('is asked for anew at a wake: the answer to the question from before is not used', async () => {
    const answers: ((body: unknown) => void)[] = []
    mockFetch.mockImplementation(
      () => new Promise((resolve) => answers.push((body) => resolve(answer(body)))),
    )
    const { clock } = await use()
    await act(async () => {
      window.dispatchEvent(new Event('pageshow'))
    })
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(mockFetch.mock.calls[0]?.[1].signal.aborted).toBe(true)

    const caller = clock.askServerNow()
    answers[0]?.({ version: null, now: SERVER - 600_000 })
    await pass()
    expect(clock.serverNow()).toBeNull()
    // The old question neither freed the place of the new one nor planned another.
    await pass(3_000)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    answers[1]?.({ version: null, now: SERVER })
    await pass()
    expect(await caller).toBe(SERVER)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['the tab is shown again', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['the page comes back', () => window.dispatchEvent(new Event('pageshow'))],
    ['the connection is back', () => window.dispatchEvent(new Event('online'))],
  ])('is asked for at once when %s', async (_name, wake) => {
    const { clock } = await use()
    await pass(1_000)
    // The server went on while the stopwatch of the device stood still.
    mockFetch.mockResolvedValue(answer({ version: null, now: SERVER + 600_000 }))
    await act(async () => {
      wake()
    })
    await pass()
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(clock.serverNow()).toBe(SERVER + 600_000)
  })

  it('is not asked for when the tab is hidden', async () => {
    await use()
    await pass(1_000)
    setHidden(true)
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})

describe('what the last question to the server met', () => {
  it.each([
    ['no network', 'offline', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['an HTTP error', 'slow', async () => answer(null, 500)],
    ['a body without a time', 'slow', async () => answer({ version: null })],
    ['a good answer', null, async () => answer({ version: null, now: SERVER })],
  ])('is known after %s: %s', async (_name, expected, reply) => {
    mockFetch.mockImplementation(reply)
    const clock = await loadClock()
    const { result } = renderHook(() => clock.useServerTrouble())
    await pass()
    expect(result.current).toBe(expected)
  })

  it('is `offline` after the time limit, not after a wake, and is forgotten with the last screen', async () => {
    hangs()
    const clock = await loadClock()
    const { result, unmount } = renderHook(() => clock.useServerTrouble())
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await pass(7_999)
    expect(result.current).toBeNull()
    await pass(1)
    expect(result.current).toBe('offline')
    unmount()
    const seen: (string | null)[] = []
    renderHook(() => seen.push(clock.useServerTrouble()))
    expect(seen[0]).toBeNull()
  })
})

describe('a question that is still open when the last screen closes', () => {
  it('leaves no trouble for the next screen', async () => {
    hangs()
    const clock = await loadClock()
    const { unmount } = renderHook(() => clock.useServerTrouble())
    unmount()
    await pass(8_000)
    const seen: (string | null)[] = []
    renderHook(() => seen.push(clock.useServerTrouble()))
    expect(seen[0]).toBeNull()
  })
})

describe('a fresh question for the time of the server', () => {
  it('gets the answer of the server, not the running clock', async () => {
    const { clock } = await use()
    await pass(1_000)
    mockFetch.mockResolvedValue(answer({ version: null, now: SERVER + 90_000 }))
    let fresh: number | undefined
    await act(async () => {
      fresh = await clock.askServerNow()
    })
    expect(fresh).toBe(SERVER + 90_000)
  })

  it('fails when the server cannot be reached', async () => {
    const { clock } = await use()
    await pass(1_000)
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    let fresh: unknown
    await act(async () => {
      fresh = await clock.askServerNow().catch((e: unknown) => e)
    })
    expect(fresh).toBeInstanceOf(Error)
  })

  it.each([
    ['gets the time of the question that replaced it at a wake', true],
    ['fails when the question that replaced it at a wake fails', false],
  ])('%s', async (_name, good) => {
    hangs()
    const { clock } = await use()
    const caller = clock.askServerNow().catch((e: unknown) => e)
    const reply = answer({ version: null, now: SERVER + 90_000 }, good ? 200 : 500)
    mockFetch.mockImplementation(async () => reply)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    expect(await caller).toEqual(good ? SERVER + 90_000 : expect.any(Error))
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })
})
