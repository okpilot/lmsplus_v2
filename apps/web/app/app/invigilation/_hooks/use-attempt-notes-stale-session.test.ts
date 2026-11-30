import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAttemptNotes } from './use-attempt-notes'

const fetchMock = vi.fn()
const reload = vi.fn()

const res = (status: number, data: unknown = {}) =>
  ({ ok: status === 200, status, json: async () => data }) as Response

const notesBody = {
  notes: [
    {
      id: 'n',
      text: 'stale note',
      authorId: 'u',
      authorName: 'A',
      createdAt: '2026-11-20T09:41:07Z',
      editedAt: null,
      editedByName: null,
    },
  ],
  totalCount: 1,
}

function deferred() {
  let resolve: (r: Response) => void = () => {}
  const promise = new Promise<Response>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload },
  })
})
afterEach(() => vi.unstubAllGlobals())

const setup = () => renderHook(({ id }) => useAttemptNotes(id), { initialProps: { id: 'a' } })
const stateOf = (r: ReturnType<typeof setup>) => r.result.current.state as Record<string, unknown>

describe('useAttemptNotes stale session results', () => {
  it('an in-flight load for the old session does not land after switching sessions', async () => {
    const d = deferred()
    fetchMock.mockReturnValueOnce(d.promise)
    const r = setup()
    act(() => {
      void r.result.current.load()
    })
    r.rerender({ id: 'b' })
    await act(async () => {
      d.resolve(res(200, notesBody))
      await d.promise
    })
    expect(stateOf(r).status).toBe('idle')
    expect(stateOf(r)).not.toHaveProperty('notes')
  })

  it('a 403 for the old session does not reload the page', async () => {
    const d = deferred()
    fetchMock.mockReturnValueOnce(d.promise)
    const r = setup()
    act(() => {
      void r.result.current.load()
    })
    r.rerender({ id: 'b' })
    await act(async () => {
      d.resolve(res(403))
      await d.promise
    })
    expect(reload).not.toHaveBeenCalled()
  })

  it('the 401 count resets on session change', async () => {
    fetchMock.mockResolvedValueOnce(res(401))
    const r = setup()
    await act(() => r.result.current.load())
    r.rerender({ id: 'b' })
    fetchMock.mockResolvedValueOnce(res(401))
    await act(() => r.result.current.load())
    expect(reload).not.toHaveBeenCalled()
  })

  it('a stale-session reload neither aborts the current fetch nor sets reloading', async () => {
    const d = deferred()
    fetchMock.mockReturnValueOnce(d.promise)
    const r = setup()
    const staleReload = r.result.current.reload
    r.rerender({ id: 'b' })
    act(() => {
      void r.result.current.load()
    })
    const init = fetchMock.mock.calls[0]?.[1] as { signal: AbortSignal }
    const { signal } = init
    await act(async () => {
      await staleReload()
    })
    expect(signal.aborted).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(r.result.current.reloading).toBe(false)
    await act(async () => {
      d.resolve(res(200, notesBody))
      await d.promise
    })
    expect(stateOf(r).status).toBe('loaded')
  })
})
