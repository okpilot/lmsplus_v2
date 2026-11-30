import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAttemptNotes } from './use-attempt-notes'

const fetchMock = vi.fn()

const body = (text: string) => ({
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
  totalCount: 1,
})
const res = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response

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
  fetchMock.mockResolvedValue(res(body('one')))
})
afterEach(() => vi.unstubAllGlobals())

const setup = () => renderHook(({ id }) => useAttemptNotes(id), { initialProps: { id: 'a' } })
const state = (r: ReturnType<typeof setup>) => r.result.current.state as Record<string, unknown>

describe('useAttemptNotes session change', () => {
  it('returns to idle without notes when the session id changes after a load', async () => {
    const r = setup()
    await act(() => r.result.current.load())
    expect(state(r).status).toBe('loaded')
    r.rerender({ id: 'b' })
    expect(state(r).status).toBe('idle')
    expect(state(r)).not.toHaveProperty('notes')
  })

  it('aborts a pending fetch when the session id changes', () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    const r = setup()
    act(() => {
      void r.result.current.load()
    })
    r.rerender({ id: 'b' })
    expect(signalOf(0).aborted).toBe(true)
  })

  it('ignores a response for the old session that resolves after the id changes', async () => {
    const d = deferred()
    fetchMock.mockReturnValueOnce(d.promise)
    const r = setup()
    act(() => {
      void r.result.current.load()
    })
    r.rerender({ id: 'b' })
    await act(async () => {
      d.resolve(res(body('stale-a')))
      await d.promise
    })
    expect(state(r).status).toBe('idle')
    expect(JSON.stringify(state(r))).not.toContain('stale-a')
  })
})
