import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startServerClock } from '@/lib/server-clock.testkit'
import { _resetRunnerExit } from '../_utils/runner-exit'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('../_utils/quiz-session-storage', () => ({
  clearActiveSessionIfCurrent: vi.fn(),
}))

import { useSessionStatusPoll } from './use-session-status-poll'

const USER = 'user-1'
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const NOW = new Date('2026-10-01T10:00:00.000Z').getTime()

const mockFetch = vi.fn()
const OK = (extraSeconds = 0) => ({
  ok: true,
  status: 200,
  json: async () => ({ extraSeconds, ended: false }),
})

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
type Props = Parameters<typeof useSessionStatusPoll>[0]
function mountPoll(over: Partial<Props> = {}) {
  return renderHook((p: Props) => useSessionStatusPoll(p), {
    initialProps: {
      userId: USER,
      sessionId: SESSION,
      enabled: true,
      initialExtraSeconds: 0,
      startedAt: new Date(NOW).toISOString(),
      timeLimitSeconds: 12,
      ...over,
    },
  })
}
function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  vi.setSystemTime(NOW)
  _resetRunnerExit()
  sessionStorage.clear()
  await startServerClock(mockFetch)
  mockFetch.mockResolvedValue(OK())
  setHidden(false)
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload: vi.fn(), assign: vi.fn() },
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  _resetRunnerExit()
})

describe('useSessionStatusPoll deadline follow-up through the grace window (T1)', () => {
  it('reads an extension written 1 s after the deadline within 2 s, before the next 10 s interval tick', async () => {
    mockFetch.mockImplementation(async () => OK(Date.now() >= NOW + 13_000 ? 30 : 0))
    const { result } = mountPoll({ timeLimitSeconds: 12 })
    await tick(12_000)
    expect(result.current.extraSeconds).toBe(0)
    await tick(2_100)
    expect(result.current.extraSeconds).toBe(30)
  })

  it('retries a deadline fetch that rejects in a hidden tab within 2 s', async () => {
    setHidden(true)
    mockFetch.mockRejectedValue(new TypeError('offline'))
    mountPoll({ timeLimitSeconds: 4 })
    await tick(4_000)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    await tick(2_000)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('makes no follow-up fetch after deadline + the 30 s server grace', async () => {
    setHidden(true)
    mountPoll({ timeLimitSeconds: 4 })
    await tick(36_000)
    const settled = mockFetch.mock.calls.length
    expect(settled).toBeGreaterThan(10)
    await tick(20_000)
    expect(mockFetch).toHaveBeenCalledTimes(settled)
  })
})

describe('useSessionStatusPoll deadline stability without a parseable startedAt (T2)', () => {
  it.each([
    ['unparseable', 'not-a-date'],
    ['missing', null],
  ])(
    'does not restart the polling effect on re-render when startedAt is %s',
    async (_n, startedAt) => {
      const props = {
        userId: USER,
        sessionId: SESSION,
        enabled: true,
        initialExtraSeconds: 0,
        startedAt,
        timeLimitSeconds: 12,
      } as unknown as Props
      const { rerender } = renderHook((p: Props) => useSessionStatusPoll(p), {
        initialProps: props,
      })
      await tick(5_000)
      rerender({ ...props })
      await tick(5_000)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    },
  )
})
