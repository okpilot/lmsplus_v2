import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportUrl } from '@/lib/constants/report-paths'
import { startServerClock } from '@/lib/server-clock.testkit'
import {
  _resetRunnerExit,
  isRunnerExiting,
  markRunnerExiting,
  resetRunnerExit,
  runnerToken,
} from '../_utils/runner-exit'

const { mockReplace, mockRefresh, mockUseRouter, mockClearActive } = vi.hoisted(() => ({
  mockReplace: vi.fn(),
  mockRefresh: vi.fn(),
  mockUseRouter: vi.fn(),
  mockClearActive: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => {
    mockUseRouter()
    return { replace: mockReplace, refresh: mockRefresh }
  },
}))
vi.mock('../_utils/quiz-session-storage', () => ({
  clearActiveSessionIfCurrent: (...a: unknown[]) => mockClearActive(...a),
}))

import { useSessionStatusPoll } from './use-session-status-poll'

const MS = 10_000
const USER = 'user-1'
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const URL = `/api/internal-exam/session-status?sessionId=${SESSION}`
const KEY = `session-status-reload:${SESSION}`
const REPORT = reportUrl('internal_exam', SESSION)

const mockFetch = vi.fn()
const reload = vi.fn()

function respond(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}
const OK = (extraSeconds = 0, ended = false) => respond(200, { extraSeconds, ended })

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
}
async function tick(ms = MS) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
function mountPoll(over: Partial<Parameters<typeof useSessionStatusPoll>[0]> = {}) {
  return renderHook((p: Parameters<typeof useSessionStatusPoll>[0]) => useSessionStatusPoll(p), {
    initialProps: {
      userId: USER,
      sessionId: SESSION,
      enabled: true,
      initialExtraSeconds: 0,
      ...over,
    },
  })
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  _resetRunnerExit()
  sessionStorage.clear()
  await startServerClock(mockFetch)
  mockFetch.mockResolvedValue(OK())
  setHidden(false)
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload, assign: vi.fn() },
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  _resetRunnerExit()
})

describe('useSessionStatusPoll', () => {
  // AC 7
  it('does not fetch before 10 s, then fetches the exact URL with an AbortSignal once per interval', async () => {
    mountPoll()
    await tick(MS - 1)
    expect(mockFetch).not.toHaveBeenCalled()
    await tick(1)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(URL)
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.cache).toBe('no-store')
    expect(init.credentials).toBe('same-origin')
    await tick(MS)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  // AC 8
  it('skips a tick while the document is hidden and fetches on the next visible tick', async () => {
    mountPoll()
    setHidden(true)
    await tick()
    expect(mockFetch).not.toHaveBeenCalled()
    setHidden(false)
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  // AC 8
  it('does not start a second request while one is in flight', async () => {
    mockFetch.mockReturnValue(new Promise(() => {}))
    mountPoll()
    await tick()
    await tick()
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  // AC 9
  it('aborts the request and clears the timer on unmount', async () => {
    mockFetch.mockReturnValue(new Promise(() => {}))
    const { unmount } = mountPoll()
    await tick()
    const signal = (mockFetch.mock.calls[0] as [string, RequestInit])[1].signal as AbortSignal
    expect(signal.aborted).toBe(false)
    unmount()
    expect(signal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  // AC 9
  it('aborts and clears the timer when enabled flips to false', async () => {
    mockFetch.mockReturnValue(new Promise(() => {}))
    const { rerender } = mountPoll()
    await tick()
    const signal = (mockFetch.mock.calls[0] as [string, RequestInit])[1].signal as AbortSignal
    rerender({ userId: USER, sessionId: SESSION, enabled: false, initialExtraSeconds: 0 })
    expect(signal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  // AC 13
  it('makes no fetch and sets no timer when enabled is false', async () => {
    mountPoll({ enabled: false })
    await tick(MS * 3)
    expect(mockFetch).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  // AC 10
  it('returns the polled extraSeconds when it exceeds the initial value', async () => {
    mockFetch.mockResolvedValue(OK(600))
    const { result } = mountPoll({ initialExtraSeconds: 300 })
    expect(result.current.extraSeconds).toBe(300)
    await tick()
    expect(result.current.extraSeconds).toBe(600)
  })

  it('keeps the extra time when an older answer gives less', async () => {
    mockFetch.mockResolvedValueOnce(OK(600)).mockResolvedValue(OK(300))
    const { result } = mountPoll()
    await tick()
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(result.current.extraSeconds).toBe(600)
  })

  // AC 10
  it('never returns less than the initial extraSeconds', async () => {
    mockFetch.mockResolvedValue(OK(0))
    const { result, rerender } = mountPoll({ initialExtraSeconds: 300 })
    await tick()
    expect(result.current.extraSeconds).toBe(300)
    rerender({ userId: USER, sessionId: SESSION, enabled: true, initialExtraSeconds: 900 })
    expect(result.current.extraSeconds).toBe(900)
  })

  // AC 10
  it.each([
    ['string extraSeconds', { extraSeconds: '600', ended: false }],
    ['missing ended', { extraSeconds: 600 }],
    ['not an object', 'ok'],
    ['null', null],
  ])('ignores a 200 whose shape is invalid (%s)', async (_n, body) => {
    mockFetch.mockResolvedValue(respond(200, body))
    const { result } = mountPoll()
    await tick()
    expect(result.current.extraSeconds).toBe(0)
    expect(mockReplace).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  // AC 11, 27
  it('replaces to the report once on ended true and stops polling', async () => {
    mockFetch.mockResolvedValue(OK(0, true))
    mountPoll()
    await tick()
    expect(mockReplace).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledWith(REPORT)
    await tick(MS * 3)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledTimes(1)
  })

  // AC 11
  it('stops polling after ended once the runner-exit guard is cleared', async () => {
    mockFetch.mockResolvedValue(OK(0, true))
    mountPoll()
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledTimes(1)
    _resetRunnerExit()
    await tick(MS * 3)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledTimes(1)
  })

  // AC 11
  it('does not replace again when a second ended 200 resolves after the first', async () => {
    const resolvers: ((v: unknown) => void)[] = []
    mockFetch.mockImplementation(() => new Promise((r) => resolvers.push(r)))
    mountPoll()
    await tick()
    await act(async () => {
      resolvers[0]?.(OK(0, true))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(mockReplace).toHaveBeenCalledTimes(1)
    await tick(MS * 2)
    expect(mockReplace).toHaveBeenCalledTimes(1)
  })

  // AC 12
  it('marks the runner exiting then reloads once on 403', async () => {
    mockFetch.mockResolvedValue(respond(403, { error: 'consent_required' }))
    mountPoll()
    await tick()
    await tick()
    await tick()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(isRunnerExiting()).toBe(true)
  })

  // AC 12
  it('does not reload on one 401 followed by a 200', async () => {
    mockFetch
      .mockResolvedValueOnce(respond(401, { error: 'unauthenticated' }))
      .mockResolvedValue(OK())
    mountPoll()
    await tick()
    await tick()
    await tick()
    expect(reload).not.toHaveBeenCalled()
  })

  // AC 12
  it('reloads once after two consecutive 401 responses', async () => {
    mockFetch.mockResolvedValue(respond(401, { error: 'unauthenticated' }))
    mountPoll()
    await tick()
    expect(reload).not.toHaveBeenCalled()
    await tick()
    await tick()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(isRunnerExiting()).toBe(true)
  })

  // AC 12
  it('resets the 401 count on any non-401 result', async () => {
    mockFetch
      .mockResolvedValueOnce(respond(401, { error: 'unauthenticated' }))
      .mockResolvedValueOnce(respond(500, { error: 'server_error' }))
      .mockResolvedValueOnce(respond(401, { error: 'unauthenticated' }))
      .mockResolvedValue(OK())
    mountPoll()
    await tick()
    await tick()
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(3)
    expect(reload).not.toHaveBeenCalled()
  })

  // AC 12, 27
  it('reloads once on 404 and writes the reload key', async () => {
    mockFetch.mockResolvedValue(respond(404, { error: 'not_found' }))
    mountPoll()
    await tick()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem(KEY)).not.toBeNull()
  })

  // AC 27
  it('does not reload on a 404 while the reload key is set', async () => {
    sessionStorage.setItem(KEY, '1')
    mockFetch.mockResolvedValue(respond(404, { error: 'not_found' }))
    mountPoll()
    await tick()
    await tick()
    expect(reload).not.toHaveBeenCalled()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    await tick()
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  // F1
  describe('immediate ticks', () => {
    const NOW = new Date('2026-10-01T10:00:00.000Z').getTime()
    const startedAt = (agoMs: number) => new Date(NOW - agoMs).toISOString()

    beforeEach(async () => {
      vi.setSystemTime(NOW)
      await startServerClock(mockFetch)
    })

    it('fetches once at the deadline, not 1 ms before it', async () => {
      mountPoll({ startedAt: startedAt(0), timeLimitSeconds: 4 })
      await tick(3_999)
      expect(mockFetch).not.toHaveBeenCalled()
      await tick(1)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('re-arms the deadline fetch when the polled extraSeconds rises', async () => {
      mockFetch.mockResolvedValueOnce(OK(0)).mockResolvedValue(OK(5))
      mountPoll({ startedAt: startedAt(0), timeLimitSeconds: 12 })
      await tick(MS)
      expect(mockFetch).toHaveBeenCalledTimes(1)
      await tick(1_999)
      expect(mockFetch).toHaveBeenCalledTimes(1)
      await tick(1)
      expect(mockFetch).toHaveBeenCalledTimes(2)
      await tick(4_999)
      expect(mockFetch).toHaveBeenCalledTimes(2)
      await tick(1)
      expect(mockFetch).toHaveBeenCalledTimes(3)
    })

    it('sets no deadline fetch when timeLimitSeconds is null', async () => {
      mountPoll({ startedAt: startedAt(0), timeLimitSeconds: null })
      await tick(MS - 1)
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('respects the in-flight guard at the deadline', async () => {
      mockFetch.mockReturnValue(new Promise(() => {}))
      mountPoll({ startedAt: startedAt(0), timeLimitSeconds: 4 })
      await tick(4_000)
      await tick(MS)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('fetches once when the tab becomes visible', async () => {
      mountPoll()
      setHidden(false)
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('does not fetch on visibilitychange while the tab is hidden', async () => {
      mountPoll()
      setHidden(true)
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('does not start a second request on visibilitychange while one is in flight', async () => {
      mockFetch.mockReturnValue(new Promise(() => {}))
      mountPoll()
      await tick()
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })
  })

  // AC 12
  it.each([
    ['500', () => mockFetch.mockResolvedValue(respond(500, { error: 'server_error' }))],
    ['400', () => mockFetch.mockResolvedValue(respond(400, { error: 'invalid_request' }))],
    ['network error', () => mockFetch.mockRejectedValue(new TypeError('offline'))],
    ['abort error', () => mockFetch.mockRejectedValue(new DOMException('aborted', 'AbortError'))],
  ])('does not reload on %s and keeps polling', async (_n, arrange) => {
    arrange()
    mountPoll()
    await tick()
    await tick()
    expect(reload).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  // AC 12
  it('aborts a hung request after 8 s, does not reload, and polls again on the next tick', async () => {
    mockFetch.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_res, rej) => {
          init.signal?.addEventListener('abort', () =>
            rej(new DOMException('aborted', 'AbortError')),
          )
        }),
    )
    mountPoll()
    await tick()
    const signal = (mockFetch.mock.calls[0] as [string, RequestInit])[1].signal as AbortSignal
    await tick(7_999)
    expect(signal.aborted).toBe(false)
    await tick(1)
    expect(signal.aborted).toBe(true)
    await tick(MS - 8_000)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(reload).not.toHaveBeenCalled()
  })

  // AC 13
  it('never calls router.refresh', async () => {
    mockFetch.mockResolvedValueOnce(OK(300)).mockResolvedValue(OK(300, true))
    mountPoll()
    await tick()
    await tick()
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  // AC 17
  it('clears the active session and marks the runner exiting before router.replace', async () => {
    const order: string[] = []
    mockClearActive.mockImplementation(() => order.push('clear'))
    mockReplace.mockImplementation(() => order.push(`replace:${isRunnerExiting()}`))
    mockFetch.mockResolvedValue(OK(0, true))
    mountPoll()
    await tick()
    expect(mockClearActive).toHaveBeenCalledWith(USER, SESSION)
    expect(order).toEqual(['clear', 'replace:true'])
  })

  // AC 17
  it('marks the runner exiting before location.reload', async () => {
    const seen: boolean[] = []
    reload.mockImplementation(() => seen.push(isRunnerExiting()))
    mockFetch.mockResolvedValue(respond(403, { error: 'inactive' }))
    mountPoll()
    await tick()
    expect(seen).toEqual([true])
  })

  // AC 26
  it('makes no replace and no reload once the runner is exiting, even on ended or 403', async () => {
    markRunnerExiting()
    mockFetch.mockResolvedValue(OK(0, true))
    mountPoll()
    await tick()
    await tick()
    mockFetch.mockResolvedValue(respond(403, { error: 'inactive' }))
    await tick()
    expect(mockReplace).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
    expect(mockClearActive).not.toHaveBeenCalled()
  })

  // AC 27
  it('sets the reload key on 403 and reloads once', async () => {
    mockFetch.mockResolvedValue(respond(403, { error: 'inactive' }))
    mountPoll()
    await tick()
    expect(sessionStorage.getItem(KEY)).not.toBeNull()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  // AC 27
  it('does not reload on a second 403 while the reload key is set', async () => {
    sessionStorage.setItem(KEY, '1')
    mockFetch.mockResolvedValue(respond(403, { error: 'inactive' }))
    mountPoll()
    await tick()
    await tick()
    expect(reload).not.toHaveBeenCalled()
  })

  // AC 27
  it('removes the reload key on a 200', async () => {
    sessionStorage.setItem(KEY, '1')
    mockFetch.mockResolvedValue(OK())
    mountPoll()
    await tick()
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })

  // AC 27 (P3, P4)
  it('does not reload and stops polling on a 404 when sessionStorage throws', async () => {
    const boom = () => {
      throw new Error('denied')
    }
    const spies = [
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(boom),
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(boom),
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(boom),
    ]
    try {
      mockFetch.mockResolvedValue(respond(404, { error: 'not_found' }))
      mountPoll()
      await tick()
      expect(reload).not.toHaveBeenCalled()
      expect(mockFetch).toHaveBeenCalledTimes(1)
      await tick()
      await tick()
      expect(mockFetch).toHaveBeenCalledTimes(1)
    } finally {
      for (const s of spies) s.mockRestore()
    }
  })

  // Z2
  describe('sessionStorage unavailable', () => {
    const boom = () => {
      throw new Error('denied')
    }
    let spies: Array<{ mockRestore: () => void }> = []
    beforeEach(() => {
      spies = [
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(boom),
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(boom),
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(boom),
      ]
    })
    afterEach(() => {
      for (const s of spies) s.mockRestore()
    })

    it('reloads once on a 403 when sessionStorage throws', async () => {
      mockFetch.mockResolvedValue(respond(403, { error: 'inactive' }))
      mountPoll()
      await tick()
      await tick()
      await tick()
      expect(reload).toHaveBeenCalledTimes(1)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('reloads once after two consecutive 401s when sessionStorage throws', async () => {
      mockFetch.mockResolvedValue(respond(401, { error: 'unauthenticated' }))
      mountPoll()
      await tick()
      expect(reload).not.toHaveBeenCalled()
      await tick()
      expect(reload).toHaveBeenCalledTimes(1)
      await tick()
      await tick()
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('does not reload a second time on a later 403 when sessionStorage throws', async () => {
      mockFetch.mockResolvedValue(respond(403, { error: 'inactive' }))
      mountPoll()
      await tick()
      expect(reload).toHaveBeenCalledTimes(1)
      _resetRunnerExit()
      await tick()
      await tick()
      expect(reload).toHaveBeenCalledTimes(1)
    })
  })

  // P4
  it('stops polling after a 404 suppressed by an existing reload key', async () => {
    sessionStorage.setItem(KEY, '1')
    mockFetch.mockResolvedValue(respond(404, { error: 'not_found' }))
    mountPoll()
    await tick()
    await tick()
    await tick()
    expect(reload).not.toHaveBeenCalled()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  // P4 (Q2)
  it('keeps polling after a 403 suppressed by an existing reload key', async () => {
    sessionStorage.setItem(KEY, '1')
    mockFetch.mockResolvedValue(respond(403, { error: 'inactive' }))
    mountPoll()
    await tick()
    await tick()
    await tick()
    expect(reload).not.toHaveBeenCalled()
    expect(mockFetch).toHaveBeenCalledTimes(3)
  })

  // P4 (Q2)
  it('keeps polling after two 401 responses suppressed by an existing reload key', async () => {
    sessionStorage.setItem(KEY, '1')
    mockFetch.mockResolvedValue(respond(401, { error: 'unauthenticated' }))
    mountPoll()
    for (let i = 0; i < 4; i++) await tick()
    expect(reload).not.toHaveBeenCalled()
    expect(mockFetch).toHaveBeenCalledTimes(4)
  })

  // P1
  describe('deadline tick while hidden', () => {
    const NOW = new Date('2026-10-01T10:00:00.000Z').getTime()
    beforeEach(async () => {
      vi.setSystemTime(NOW)
      await startServerClock(mockFetch)
    })

    it('fetches at the deadline while the tab is hidden', async () => {
      setHidden(true)
      mountPoll({ startedAt: new Date(NOW).toISOString(), timeLimitSeconds: 4 })
      await tick(4_000)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('makes no fetch from an interval tick while the tab is hidden', async () => {
      setHidden(true)
      mountPoll({ timeLimitSeconds: null })
      await tick(MS)
      await tick(MS)
      expect(mockFetch).not.toHaveBeenCalled()
    })

    // Q1
    it('runs exactly one more fetch when the in-flight request settles after a hidden deadline tick', async () => {
      const resolvers: ((v: unknown) => void)[] = []
      mockFetch.mockImplementation(() => new Promise((r) => resolvers.push(r)))
      mountPoll({ startedAt: new Date(NOW).toISOString(), timeLimitSeconds: 12 })
      await tick(MS)
      setHidden(true)
      await tick(2_000)
      expect(mockFetch).toHaveBeenCalledTimes(1)
      mockFetch.mockResolvedValue(OK())
      await act(async () => {
        resolvers[0]?.(OK())
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })
  })
})

describe('the stored answers when the attempt has ended', () => {
  it('stay while the attempt runs and are removed when the server says it ended', async () => {
    const key = `quiz-unsent:${USER}:${SESSION}`
    sessionStorage.setItem(key, '{}')
    mountPoll()
    await tick()
    expect(sessionStorage.getItem(key)).toBe('{}')

    mockFetch.mockResolvedValue(OK(0, true))
    await tick()

    expect(sessionStorage.getItem(key)).toBeNull()
  })
})

describe('the check that the time of an exam is over', () => {
  it('counts the extra time that another read got while its own answer was on the way', async () => {
    const { result } = mountPoll({
      startedAt: new Date(Date.now() - 100_000).toISOString(),
      timeLimitSeconds: 60,
    })
    let answerOld: (response: unknown) => void = () => {}
    mockFetch.mockReturnValueOnce(new Promise((resolve) => (answerOld = resolve)))
    mockFetch.mockResolvedValue(OK(600))
    const check = result.current.confirmTimeOver?.(runnerToken())
    await tick(5_000)
    await tick(5_000)
    expect(result.current.extraSeconds).toBe(600)

    let over: string | undefined
    await act(async () => {
      answerOld(OK(0))
      over = await check
    })
    expect(over).toBe('running')
  })

  it('is not offered to an exam that is not polled', () => {
    const { result } = mountPoll({ enabled: false })

    expect(result.current.confirmTimeOver).toBeUndefined()
  })

  it('fails, so that the sign-in server is asked, when the read gets a 401', async () => {
    mockFetch.mockResolvedValue(respond(401, { error: 'unauthenticated' }))
    const { result } = mountPoll()

    let answer: unknown
    await act(async () => {
      answer = await result.current.confirmTimeOver?.(runnerToken()).catch((e: unknown) => e)
    })

    expect(answer).toBeInstanceOf(Error)
  })

  it.each([
    ['opens the report of an ended attempt for the screen that asked', false, [[REPORT]]],
    ['does not move a screen that was opened after the question was asked', true, []],
  ])('%s', async (_name, reopened, navigations) => {
    mockFetch.mockResolvedValue(OK(0, true))
    const { result } = mountPoll()
    const token = runnerToken()
    if (reopened) resetRunnerExit()

    let answer: string | undefined
    await act(async () => {
      answer = await result.current.confirmTimeOver?.(token)
    })

    expect(answer).toBe('ended')
    expect(mockReplace.mock.calls).toEqual(navigations)
  })

  it.each([
    ['keeps the exam running with the extra time that the page was opened with', 300, 'running'],
    ['says that the time is over when the page was opened without extra time', 0, 'over'],
  ])('%s, when the read gives less', async (_name, initialExtraSeconds, expected) => {
    mockFetch.mockResolvedValue(OK(0))
    const { result } = mountPoll({
      initialExtraSeconds,
      startedAt: new Date(Date.now() - 100_000).toISOString(),
      timeLimitSeconds: 60,
    })

    let answer: string | undefined
    await act(async () => {
      answer = await result.current.confirmTimeOver?.(runnerToken())
    })

    expect(answer).toBe(expected)
  })
})
