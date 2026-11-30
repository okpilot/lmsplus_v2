import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAttemptNotes } from './use-attempt-notes'

const fetchMock = vi.fn()
const reload = vi.fn()
const URL_S1 = '/api/invigilation/attempt-notes?sessionId=s-1'

const body = (text: string, totalCount = 1) => ({
  notes: [
    {
      id: 'n',
      text,
      authorId: 'u',
      authorName: 'A',
      createdAt: '2026-11-20T09:41:07Z',
      editedAt: null,
      editedByName: null,
    },
  ],
  totalCount,
})
const res = (status: number, data: unknown = {}) =>
  ({ ok: status === 200, status, json: async () => data }) as Response

function deferred() {
  let resolve: (r: Response) => void = () => {}
  const promise = new Promise<Response>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const signalOf = (i: number): AbortSignal => {
  const init = fetchMock.mock.calls[i]?.[1] as RequestInit | undefined
  if (!init?.signal) throw new Error('no signal')
  return init.signal
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload },
  })
  fetchMock.mockResolvedValue(res(200, body('one')))
})
afterEach(() => vi.unstubAllGlobals())

const setup = () => renderHook(() => useAttemptNotes('s-1'))
const state = (r: ReturnType<typeof setup>) => r.result.current.state as Record<string, unknown>

describe('useAttemptNotes (A15)', () => {
  it('does not fetch on mount', () => {
    setup()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('load fetches ?sessionId= with no-store and an abort signal', async () => {
    const r = setup()
    await act(() => r.result.current.load())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(URL_S1)
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ cache: 'no-store' })
    expect(signalOf(0)).toBeInstanceOf(AbortSignal)
    expect(state(r)).toMatchObject({ status: 'loaded', totalCount: 1 })
  })

  it('a second load aborts the first instead of being dropped', async () => {
    const d = deferred()
    fetchMock.mockReturnValueOnce(d.promise)
    const r = setup()
    act(() => {
      void r.result.current.load()
    })
    await act(() => r.result.current.load())
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(signalOf(0).aborted).toBe(true)
  })

  it('never lets a stale response from an aborted request set state', async () => {
    const d = deferred()
    fetchMock.mockReturnValueOnce(d.promise).mockResolvedValueOnce(res(200, body('fresh')))
    const r = setup()
    act(() => {
      void r.result.current.load()
    })
    await act(() => r.result.current.load())
    await act(async () => {
      d.resolve(res(200, body('stale')))
      await d.promise
    })
    expect(JSON.stringify(state(r))).toContain('fresh')
    expect(JSON.stringify(state(r))).not.toContain('stale')
  })

  it('reload fetches again and replaces the data', async () => {
    const r = setup()
    await act(() => r.result.current.load())
    fetchMock.mockResolvedValueOnce(res(200, body('two')))
    await act(() => r.result.current.reload())
    expect(JSON.stringify(state(r))).toContain('two')
  })

  it('reloads the page once on 403, however many 403s follow', async () => {
    fetchMock.mockResolvedValue(res(403, { error: 'consent_required' }))
    const r = setup()
    await act(() => r.result.current.load())
    await act(() => r.result.current.load())
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('shows an error on the first 401 and reloads once on a second consecutive 401', async () => {
    fetchMock.mockResolvedValue(res(401, { error: 'unauthenticated' }))
    const r = setup()
    await act(() => r.result.current.load())
    expect(state(r).status).toBe('error')
    expect(reload).not.toHaveBeenCalled()
    await act(() => r.result.current.load())
    expect(reload).toHaveBeenCalledTimes(1)
    await act(() => r.result.current.load())
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('resets the 401 count on a 200', async () => {
    fetchMock
      .mockResolvedValueOnce(res(401))
      .mockResolvedValueOnce(res(200, body('ok')))
      .mockResolvedValueOnce(res(401))
    const r = setup()
    await act(() => r.result.current.load())
    await act(() => r.result.current.load())
    await act(() => r.result.current.load())
    expect(reload).not.toHaveBeenCalled()
  })

  it('resets the 401 count on any other status', async () => {
    fetchMock
      .mockResolvedValueOnce(res(401))
      .mockResolvedValueOnce(res(500))
      .mockResolvedValueOnce(res(401))
    const r = setup()
    await act(() => r.result.current.load())
    await act(() => r.result.current.load())
    await act(() => r.result.current.load())
    expect(reload).not.toHaveBeenCalled()
  })

  it.each([404, 500])('sets the error state on %i without reloading', async (status) => {
    fetchMock.mockResolvedValue(res(status))
    const r = setup()
    await act(() => r.result.current.load())
    expect(state(r).status).toBe('error')
    expect(reload).not.toHaveBeenCalled()
  })

  it('sets the error state when fetch rejects', async () => {
    fetchMock.mockRejectedValue(new TypeError('network'))
    const r = setup()
    await act(() => r.result.current.load())
    expect(state(r).status).toBe('error')
  })

  it('reset aborts the in-flight request and returns to the unloaded state', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    const r = setup()
    act(() => {
      void r.result.current.load()
    })
    act(() => r.result.current.reset())
    expect(signalOf(0).aborted).toBe(true)
    expect(state(r).status).not.toBe('loading')
    expect(state(r).status).not.toBe('loaded')
  })

  it('aborts the in-flight request on unmount', () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    const r = setup()
    act(() => {
      void r.result.current.load()
    })
    r.unmount()
    expect(signalOf(0).aborted).toBe(true)
  })
})
