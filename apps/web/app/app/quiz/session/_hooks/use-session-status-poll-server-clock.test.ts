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
  /** Set: the version address answers only when the test lets it. */
  held: null as (() => void)[] | null,
}
let mountedAt = 0
const elapsed = () => performance.now() - mountedAt
const respond = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

async function fakeFetch(url: string) {
  if (url.startsWith('/api/version')) {
    if (net.time === null) throw new TypeError('Failed to fetch')
    const answer = respond({ version: null, now: net.time() })
    const { held } = net
    return held ? new Promise((resolve) => held.push(() => resolve(answer))) : answer
  }
  net.statusAt.push(elapsed())
  return respond({ extraSeconds: net.extraSeconds, ended: false })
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
  net.held = null
  vi.stubGlobal('fetch', fakeFetch)
  Object.defineProperty(document, 'hidden', { configurable: true, value: false })
})

afterEach(() => {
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
  it.each([
    ['running', 'slow device', 70, -WRONG, 'running'],
    ['running', 'fast device', 70, WRONG, 'running'],
    ['over', 'slow device', 50, -WRONG, 'over'],
  ])('says %s by the fresh time of the server (%s)', async (_s, _d, left, wrong, expected) => {
    vi.setSystemTime(SERVER + wrong)
    // 60 s have passed at the server, `left` is the limit.
    net.time = () => SERVER + 60_000 + elapsed()
    const { result, token } = await mount(left)
    await pass(100)
    let answer: string | undefined
    await act(async () => {
      answer = await result.current.confirmTimeOver?.(token())
    })
    expect(answer).toBe(expected)
  })

  it('counts extra time that arrives while the server is asked for its time', async () => {
    vi.setSystemTime(SERVER)
    // 60 s have passed at the server, the limit is 50 s.
    net.time = () => SERVER + 60_000 + elapsed()
    const { result, token } = await mount(50)
    await pass(100)
    const held: (() => void)[] = []
    net.held = held
    let answer: string | undefined
    let check: Promise<void> | undefined
    await act(async () => {
      check = result.current.confirmTimeOver?.(token()).then((a) => {
        answer = a
      })
    })
    // The next status read brings 100 s of extra time.
    net.extraSeconds = 100
    await pass(2_100)
    expect(result.current.extraSeconds).toBe(100)
    await act(async () => {
      for (const release of held) release()
      await check
    })
    expect(answer).toBe('running')
  })

  it('fails when the time of the server cannot be read', async () => {
    vi.setSystemTime(SERVER + WRONG)
    const { result, token } = await mount(60)
    await pass(100)
    net.time = null
    let answer: unknown
    await act(async () => {
      answer = await result.current.confirmTimeOver?.(token()).catch((e: unknown) => e)
    })
    expect(answer).toBeInstanceOf(Error)
  })
})
