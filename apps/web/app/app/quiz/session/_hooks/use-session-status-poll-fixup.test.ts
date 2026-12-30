import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportUrl } from '@/lib/constants/report-paths'
import { startServerClock } from '@/lib/server-clock.testkit'
import { _resetRunnerExit, resetRunnerExit } from '../_utils/runner-exit'

const { mockReplace, mockClearActive } = vi.hoisted(() => ({
  mockReplace: vi.fn(),
  mockClearActive: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, refresh: vi.fn() }),
}))
vi.mock('../_utils/quiz-session-storage', () => ({
  clearActiveSessionIfCurrent: (...a: unknown[]) => mockClearActive(...a),
}))

import { NAV_FALLBACK_MS } from './quiz-submit-handlers'
import { useSessionStatusPoll } from './use-session-status-poll'

const MS = 10_000
const USER = 'user-1'
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const REPORT = reportUrl('internal_exam', SESSION)
const NOW = new Date('2026-10-01T10:00:00.000Z').getTime()

const mockFetch = vi.fn()
const assign = vi.fn()

function respond(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}
const OK = (extraSeconds = 0, ended = false) => respond(200, { extraSeconds, ended })

async function tick(ms = MS) {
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
function abortable() {
  return (_url: string, init: RequestInit) =>
    new Promise((_res, rej) => {
      init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))
    })
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  vi.setSystemTime(NOW)
  _resetRunnerExit()
  sessionStorage.clear()
  await startServerClock(mockFetch)
  mockFetch.mockResolvedValue(OK())
  Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload: vi.fn(), assign },
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  _resetRunnerExit()
})

describe('useSessionStatusPoll pending deadline tick (G1)', () => {
  it('runs exactly one extra fetch right after the in-flight request settles when the deadline hit it', async () => {
    const resolvers: ((v: unknown) => void)[] = []
    mockFetch.mockImplementation(() => new Promise((r) => resolvers.push(r)))
    mountPoll()
    await tick(MS)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    await tick(2_000)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    mockFetch.mockResolvedValue(OK())
    await act(async () => {
      resolvers[0]?.(OK())
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(mockFetch).toHaveBeenCalledTimes(2)
    await tick(1_999)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('does not run an extra fetch after an in-flight request settles when only interval ticks met it', async () => {
    const resolvers: ((v: unknown) => void)[] = []
    mockFetch.mockImplementation(() => new Promise((r) => resolvers.push(r)))
    mountPoll({ timeLimitSeconds: null })
    await tick(MS)
    await tick(MS - 1)
    mockFetch.mockResolvedValue(OK())
    await act(async () => {
      resolvers[0]?.(OK())
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('runs the pending tick after the 8 s timeout aborts the in-flight request', async () => {
    mockFetch.mockImplementation(abortable())
    mountPoll()
    await tick(MS)
    await tick(2_000)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    await tick(6_000)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('makes no fetch from a pending tick after the polling effect was cleaned up', async () => {
    const resolvers: ((v: unknown) => void)[] = []
    mockFetch.mockImplementation(() => new Promise((r) => resolvers.push(r)))
    const { rerender } = mountPoll()
    await tick(MS)
    await tick(2_000)
    rerender({
      userId: USER,
      sessionId: SESSION,
      enabled: true,
      initialExtraSeconds: 1_000,
      startedAt: new Date(NOW).toISOString(),
      timeLimitSeconds: 12,
    })
    await act(async () => {
      resolvers[0]?.(OK())
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})

describe('useSessionStatusPoll ended hard-navigation fallback (G2)', () => {
  it('assigns the report URL after NAV_FALLBACK_MS when router.replace does not leave the page', async () => {
    mockFetch.mockResolvedValue(OK(0, true))
    mountPoll({ timeLimitSeconds: null })
    await tick(MS)
    expect(mockReplace).toHaveBeenCalledWith(REPORT)
    await tick(NAV_FALLBACK_MS - 1)
    expect(assign).not.toHaveBeenCalled()
    await tick(1)
    expect(assign).toHaveBeenCalledTimes(1)
    expect(assign).toHaveBeenCalledWith(REPORT)
  })

  it('does not assign when the runner token changed before the fallback fires', async () => {
    mockFetch.mockResolvedValue(OK(0, true))
    mountPoll({ timeLimitSeconds: null })
    await tick(MS)
    resetRunnerExit()
    await tick(NAV_FALLBACK_MS + 1)
    expect(assign).not.toHaveBeenCalled()
  })

  it('keeps the fallback armed when the first ended result moves the deadline and restarts the effect', async () => {
    mockFetch.mockResolvedValue(OK(600, true))
    mountPoll()
    await tick(MS)
    await tick(NAV_FALLBACK_MS + 1)
    expect(assign).toHaveBeenCalledWith(REPORT)
  })

  it('clears the fallback timer on unmount', async () => {
    mockFetch.mockResolvedValue(OK(0, true))
    const { unmount } = mountPoll({ timeLimitSeconds: null })
    await tick(MS)
    unmount()
    await tick(NAV_FALLBACK_MS + 1)
    expect(assign).not.toHaveBeenCalled()
  })
})
