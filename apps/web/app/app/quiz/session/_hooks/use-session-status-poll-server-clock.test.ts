// The real clock of the server is used here: only `fetch` is faked.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('../_utils/quiz-session-storage', () => ({
  clearActiveSessionIfCurrent: vi.fn(),
}))

const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SERVER = Date.parse('2026-10-01T12:00:00.000Z')
const WRONG = 5 * 60_000

const net = {
  /** `null`: the version address does not answer. Otherwise the server is this far ahead. */
  time: null as (() => number) | null,
  statusAt: [] as number[],
  extraSeconds: 0,
  /** The time of the server in the status answer; `null`: the answer has none. */
  statusTime: null as (() => number) | null,
}
let mountedAt = 0
const elapsed = () => performance.now() - mountedAt
const respond = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

async function fakeFetch(url: string) {
  if (url.startsWith('/api/version')) {
    if (net.time === null) throw new TypeError('Failed to fetch')
    return respond({ version: null, now: net.time() })
  }
  net.statusAt.push(elapsed())
  const now = net.statusTime?.()
  return respond({ extraSeconds: net.extraSeconds, ended: false, now })
}
const serverOnTime = () => SERVER + elapsed()

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

/** The clock keeps its last answer for the whole app, so each test loads its own. */
async function mount(timeLimitSeconds: number) {
  vi.resetModules()
  const { useSessionStatusPoll } = await import('./use-session-status-poll')
  const runner = await import('../_utils/runner-exit')
  mountedAt = performance.now()
  const hook = renderHook(() =>
    useSessionStatusPoll({
      userId: 'user-1',
      sessionId: SESSION,
      enabled: true,
      initialExtraSeconds: 0,
      startedAt: new Date(SERVER).toISOString(),
      timeLimitSeconds,
    }),
  )
  return { ...hook, token: () => runner.runnerToken() }
}

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  net.time = serverOnTime
  net.statusAt = []
  net.extraSeconds = 0
  net.statusTime = null
  vi.stubGlobal('fetch', fakeFetch)
  Object.defineProperty(document, 'hidden', { configurable: true, value: false })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the end of the exam time, as the status read plans it', () => {
  it.each([
    ['slow', -WRONG],
    ['fast', WRONG],
  ])('is the one of the server when the device is 5 minutes %s', async (_name, wrong) => {
    vi.setSystemTime(SERVER + wrong)
    await mount(4)
    await pass(3_900)
    expect(net.statusAt).toEqual([])
    await pass(200)
    expect(net.statusAt).toHaveLength(1)
  })

  it('is not planned before the server answered, and is planned when it does', async () => {
    vi.setSystemTime(SERVER + WRONG)
    net.time = null
    await mount(8)
    await pass(1_000)
    // No plan from the device clock, which says that the end is past.
    expect(net.statusAt).toEqual([])
    net.time = serverOnTime
    await pass(6_900)
    expect(net.statusAt).toEqual([])
    await pass(200)
    expect(net.statusAt).toHaveLength(1)
  })

  it('is planned again with each new answer, without restarting the 10 s read', async () => {
    vi.setSystemTime(SERVER)
    await mount(118)
    await pass(5_000)
    // The stopwatch of the device stood still: the server is 80 s further.
    net.time = () => serverOnTime() + 80_000
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await pass(4_999)
    expect(net.statusAt).toEqual([])
    await pass(1)
    expect(net.statusAt).toEqual([10_000])
    // 118 s for the server is 38 s after the mount, between two 10 s reads.
    await pass(27_900)
    expect(net.statusAt.filter((t) => t > 30_000)).toEqual([])
    await pass(200)
    expect(net.statusAt.some((t) => t >= 37_900 && t < 38_100)).toBe(true)
  })
})

describe('the plan after a sleep in which only the stopwatch ran', () => {
  it('is made again with an answer that leaves the clock as it is', async () => {
    vi.setSystemTime(SERVER)
    await mount(118)
    await pass(5_000)
    // The timers stood still for 80 s.
    const stopwatch = performance.now.bind(performance)
    vi.spyOn(performance, 'now').mockImplementation(() => stopwatch() + 80_000)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await pass(33_100)
    expect(net.statusAt.some((t) => t >= 117_900 && t < 118_100)).toBe(true)
  })
})

describe('the time after the end', () => {
  it('has no status read for a new answer of the server, only the 10 s read', async () => {
    vi.setSystemTime(SERVER)
    await mount(4)
    await pass(41_000)
    const reads = net.statusAt.length
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await pass(3_000)
    expect(net.statusAt).toHaveLength(reads)
  })
})

describe('the check that the time of an exam is over', () => {
  // 60 s have passed at the server.
  const later = () => SERVER + 60_000 + elapsed()

  async function check(timeLimitSeconds: number) {
    const { result, token } = await mount(timeLimitSeconds)
    await pass(100)
    let answer: unknown
    await act(async () => {
      answer = await result.current.confirmTimeOver?.(token()).catch((e: unknown) => e)
    })
    return answer
  }

  it.each([
    ['running', 'before the end, slow device', 70, 0, -WRONG],
    ['running', 'before the end, fast device', 70, 0, WRONG],
    ['over', 'after the end, slow device', 50, 0, -WRONG],
    ['running', 'after the end, with extra time in the answer', 50, 100, 0],
  ])(
    'says %s by the time in the status answer, without the version address (%s)',
    async (expected, _n, limit, extra, wrong) => {
      vi.setSystemTime(SERVER + wrong)
      net.time = null
      net.statusTime = later
      net.extraSeconds = extra
      expect(await check(limit)).toBe(expected)
    },
  )

  it.each([
    ['running', 70],
    ['over', 50],
  ])('says %s by the running clock when the status answer has no time', async (expected, limit) => {
    vi.setSystemTime(SERVER)
    net.time = later
    expect(await check(limit)).toBe(expected)
  })

  it('says over when the status answer has exactly the time of the end', async () => {
    vi.setSystemTime(SERVER)
    net.time = null
    net.statusTime = () => SERVER + 60_000
    expect(await check(60)).toBe('over')
  })

  it('fails when neither the status answer nor the clock has a time', async () => {
    vi.setSystemTime(SERVER + WRONG)
    net.time = null
    expect(await check(60)).toBeInstanceOf(Error)
  })
})
