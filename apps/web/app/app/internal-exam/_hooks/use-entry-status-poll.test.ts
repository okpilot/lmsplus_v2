import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AvailableInternalExam } from '../queries'

const { mockRefresh, mockUseRouter } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
  mockUseRouter: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => {
    mockUseRouter()
    return { refresh: mockRefresh }
  },
}))

import { useEntryStatusPoll } from './use-entry-status-poll'

const MS = 10_000
const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const URL = '/api/internal-exam/entry-status'

function row(
  id: string,
  sitting: { status: string; admitted: boolean; scheduledAt?: string } | null,
): AvailableInternalExam {
  return {
    id,
    subjectId: 's',
    subjectName: 'Air Law',
    subjectShort: '010',
    expiresAt: '2026-11-29T23:00:00.000Z',
    issuedAt: '2026-11-29T09:00:00.000Z',
    admitted: sitting?.admitted ?? true,
    sitting: sitting && {
      id: `sit-${id}`,
      scheduledAt: sitting.scheduledAt ?? new Date().toISOString(),
      mode: 'remote',
      status: sitting.status,
    },
  } as unknown as AvailableInternalExam
}

const PENDING = () => [row(ID_A, { status: 'open', admitted: false })]

const mockFetch = vi.fn()
const reload = vi.fn()

function respond(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}
function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
}
async function tick(ms = MS) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  vi.stubGlobal('fetch', mockFetch)
  mockFetch.mockResolvedValue(respond(200, [{ id: ID_A, admitted: false, sittingStatus: 'open' }]))
  setHidden(false)
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload },
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useEntryStatusPoll', () => {
  it('does not fetch before 10 s, then fetches the exact URL with an AbortSignal once per interval', async () => {
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick(MS - 1)
    expect(mockFetch).not.toHaveBeenCalled()
    await tick(1)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(URL)
    expect(init.signal).toBeInstanceOf(AbortSignal)
    await tick(MS)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('skips a tick while the document is hidden and fetches on the next visible tick', async () => {
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    setHidden(true)
    await tick()
    expect(mockFetch).not.toHaveBeenCalled()
    setHidden(false)
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('does not start a second request while one is in flight', async () => {
    mockFetch.mockReturnValue(new Promise(() => {}))
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    await tick()
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('aborts the request and clears the timer on unmount', async () => {
    mockFetch.mockReturnValue(new Promise(() => {}))
    const rows = PENDING()
    const { unmount } = renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    const signal = (mockFetch.mock.calls[0] as [string, RequestInit])[1].signal as AbortSignal
    expect(signal.aborted).toBe(false)
    unmount()
    expect(signal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('aborts and clears the timer when enabled flips to false', async () => {
    mockFetch.mockReturnValue(new Promise(() => {}))
    const first = PENDING()
    const { rerender } = renderHook(({ rows }) => useEntryStatusPoll(rows, false), {
      initialProps: { rows: first },
    })
    await tick()
    const signal = (mockFetch.mock.calls[0] as [string, RequestInit])[1].signal as AbortSignal
    rerender({ rows: [row(ID_A, null)] })
    expect(signal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('merges a valid 200 into the returned rows', async () => {
    mockFetch.mockResolvedValue(respond(200, [{ id: ID_A, admitted: true, sittingStatus: 'open' }]))
    const rows = PENDING()
    const { result } = renderHook(() => useEntryStatusPoll(rows, false))
    expect(result.current[0]?.admitted).toBe(false)
    await tick()
    expect(result.current[0]?.admitted).toBe(true)
    expect(result.current[0]?.sitting?.status).toBe('open')
  })

  it('drops a row that the live response no longer lists', async () => {
    mockFetch.mockResolvedValue(respond(200, []))
    const rows = PENDING()
    const { result } = renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    expect(result.current).toEqual([])
  })

  it('ignores a 200 whose shape is invalid', async () => {
    mockFetch.mockResolvedValue(respond(200, [{ id: 'not-a-uuid', admitted: 'yes' }]))
    const rows = PENDING()
    const { result } = renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    expect(result.current).toEqual(rows)
  })

  it.each([
    [403, { error: 'consent_required' }],
    [403, { error: 'inactive' }],
  ])('reloads the page once on %s %j', async (status, body) => {
    mockFetch.mockResolvedValue(respond(status, body))
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    await tick()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload on one 401 followed by a 200', async () => {
    mockFetch
      .mockResolvedValueOnce(respond(401, { error: 'unauthenticated' }))
      .mockResolvedValue(respond(200, [{ id: ID_A, admitted: false, sittingStatus: 'open' }]))
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    await tick()
    await tick()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads once after two consecutive 401 responses', async () => {
    mockFetch.mockResolvedValue(respond(401, { error: 'unauthenticated' }))
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    expect(reload).not.toHaveBeenCalled()
    await tick()
    await tick()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['500', () => mockFetch.mockResolvedValue(respond(500, { error: 'server_error' }))],
    ['network error', () => mockFetch.mockRejectedValue(new TypeError('offline'))],
    ['abort error', () => mockFetch.mockRejectedValue(new DOMException('aborted', 'AbortError'))],
  ])('does not reload on %s and keeps polling', async (_n, arrange) => {
    arrange()
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    await tick()
    expect(reload).not.toHaveBeenCalled()
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('discards stale live state when the rows identity changes', async () => {
    mockFetch.mockResolvedValue(respond(200, [{ id: ID_A, admitted: true, sittingStatus: 'open' }]))
    const { result, rerender } = renderHook(({ rows }) => useEntryStatusPoll(rows, false), {
      initialProps: { rows: PENDING() },
    })
    await tick()
    expect(result.current[0]?.admitted).toBe(true)
    rerender({ rows: PENDING() })
    expect(result.current[0]?.admitted).toBe(false)
  })

  it('never calls useRouter or router.refresh', async () => {
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    await tick()
    expect(mockUseRouter).not.toHaveBeenCalled()
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  it('stays disabled with no rows, and with only legacy rows', async () => {
    for (const rows of [[] as AvailableInternalExam[], [row(ID_A, null)]]) {
      renderHook(() => useEntryStatusPoll(rows, false))
    }
    await tick(MS * 3)
    expect(mockFetch).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stays disabled for a sitting row whose status is null', async () => {
    const r = row(ID_A, { status: 'open', admitted: false })
    const rows = [{ ...r, sitting: { ...r.sitting, status: null } }] as AvailableInternalExam[]
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick(MS * 3)
    expect(mockFetch).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps polling while every sitting row is open and admitted', async () => {
    mockFetch.mockResolvedValue(respond(200, [{ id: ID_A, admitted: true, sittingStatus: 'open' }]))
    const rows = [row(ID_A, { status: 'open', admitted: true })]
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    await tick(MS * 2)
    expect(mockFetch).toHaveBeenCalledTimes(3)
  })

  it('drops an open admitted row absent from the next response', async () => {
    mockFetch.mockResolvedValue(respond(200, []))
    const rows = [row(ID_A, { status: 'open', admitted: true })]
    const { result } = renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    expect(result.current).toEqual([])
  })

  it('polls a scheduled row for a later day', async () => {
    const rows = [
      row(ID_A, { status: 'scheduled', admitted: false, scheduledAt: '2099-01-01T09:00:00Z' }),
    ]
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('does not reload on 401, network error, 401', async () => {
    mockFetch
      .mockResolvedValueOnce(respond(401, { error: 'unauthenticated' }))
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValue(respond(401, { error: 'unauthenticated' }))
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    await tick()
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(3)
    expect(reload).not.toHaveBeenCalled()
  })

  it('keeps the 401 count across an aborted request', async () => {
    mockFetch
      .mockResolvedValueOnce(respond(401, { error: 'unauthenticated' }))
      .mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('a', 'AbortError')),
            )
          }),
      )
      .mockResolvedValue(respond(401, { error: 'unauthenticated' }))
    renderHook(() => useEntryStatusPoll(PENDING(), false))
    await tick()
    await tick()
    await tick(8_000)
    expect(reload).not.toHaveBeenCalled()
    await tick(MS)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('fetches for an open row that is not admitted', async () => {
    renderHook(() => useEntryStatusPoll(PENDING(), false))
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the in-flight guard across enabled false then true until the stale request settles', async () => {
    const settle: (() => void)[] = []
    mockFetch.mockImplementation(
      () =>
        new Promise((_res, rej) => {
          settle.push(() => rej(new DOMException('aborted', 'AbortError')))
        }),
    )
    const { rerender } = renderHook(({ rows }) => useEntryStatusPoll(rows, false), {
      initialProps: { rows: PENDING() },
    })
    await tick()
    rerender({ rows: [row(ID_A, null)] })
    expect(vi.getTimerCount()).toBe(0)
    rerender({ rows: PENDING() })
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    await act(async () => {
      settle[0]?.()
    })
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('does not reload when unmounted after a 403 resolves but before the continuation runs', async () => {
    let resolveFetch: (v: unknown) => void = () => {}
    mockFetch.mockReturnValue(new Promise((r) => (resolveFetch = r)))
    const { unmount } = renderHook(() => useEntryStatusPoll(PENDING(), false))
    await tick()
    resolveFetch(respond(403, { error: 'inactive' }))
    unmount()
    await tick()
    expect(reload).not.toHaveBeenCalled()
  })

  it('aborts a hung request after 8 s and polls again on the next tick', async () => {
    mockFetch.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_res, rej) => {
          init.signal?.addEventListener('abort', () =>
            rej(new DOMException('aborted', 'AbortError')),
          )
        }),
    )
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const signal = (mockFetch.mock.calls[0] as [string, RequestInit])[1].signal as AbortSignal
    await tick(7_999)
    expect(signal.aborted).toBe(false)
    await tick(1)
    expect(signal.aborted).toBe(true)
    await tick(MS - 8_000)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('does not fetch while paused and fetches on the next tick once unpaused', async () => {
    const rows = PENDING()
    const { rerender } = renderHook(({ paused }) => useEntryStatusPoll(rows, paused), {
      initialProps: { paused: true },
    })
    await tick()
    await tick()
    expect(mockFetch).not.toHaveBeenCalled()
    rerender({ paused: false })
    await tick()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('reloads once when the response contains an id absent from the rows', async () => {
    mockFetch.mockResolvedValue(
      respond(200, [
        { id: ID_A, admitted: false, sittingStatus: 'open' },
        { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', admitted: false, sittingStatus: 'open' },
      ]),
    )
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, false))
    await tick()
    await tick()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload for an unknown id while paused', async () => {
    mockFetch.mockResolvedValue(
      respond(200, [
        { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', admitted: false, sittingStatus: 'open' },
      ]),
    )
    const rows = PENDING()
    renderHook(() => useEntryStatusPoll(rows, true))
    await tick()
    expect(mockFetch).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })
  describe('in-flight request when paused', () => {
    const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

    async function pauseWhileInFlight(body: unknown, status = 200) {
      let resolve: (v: unknown) => void = () => {}
      mockFetch.mockReturnValue(new Promise((r) => (resolve = r)))
      const rows = PENDING()
      const hook = renderHook(({ paused }) => useEntryStatusPoll(rows, paused), {
        initialProps: { paused: false },
      })
      await tick()
      const signal = (mockFetch.mock.calls[0] as [string, RequestInit])[1].signal as AbortSignal
      hook.rerender({ paused: true })
      await act(async () => {
        resolve(respond(status, body))
        await vi.advanceTimersByTimeAsync(0)
      })
      return { signal, hook, rows }
    }

    it('aborts the in-flight request on pause', async () => {
      const { signal } = await pauseWhileInFlight([])
      expect(signal.aborted).toBe(true)
    })

    it('discards an unknown-id response', async () => {
      await pauseWhileInFlight([{ id: OTHER, admitted: false, sittingStatus: 'open' }])
      expect(reload).not.toHaveBeenCalled()
    })

    it('discards a 403 response', async () => {
      await pauseWhileInFlight({}, 403)
      expect(reload).not.toHaveBeenCalled()
    })

    it('discards a response that drops the row', async () => {
      const { hook, rows } = await pauseWhileInFlight([])
      expect(hook.result.current).toBe(rows)
      expect(reload).not.toHaveBeenCalled()
    })

    it('discards an admitted response', async () => {
      const { hook, rows } = await pauseWhileInFlight([
        { id: ID_A, admitted: true, sittingStatus: 'open' },
      ])
      expect(hook.result.current).toBe(rows)
    })
  })
})
