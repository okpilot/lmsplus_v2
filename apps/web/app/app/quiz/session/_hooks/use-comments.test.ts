import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { _resetRunnerExit, isRunnerExiting } from '../_utils/runner-exit'

const m = vi.hoisted(() => ({ createComment: vi.fn(), deleteComment: vi.fn() }))
vi.mock('../../actions/comments', () => ({
  createComment: (...a: unknown[]) => m.createComment(...a),
  deleteComment: (...a: unknown[]) => m.deleteComment(...a),
}))

import { useComments } from './use-comments'

const Q1 = '00000000-0000-4000-8000-000000000001'
const Q2 = '00000000-0000-4000-8000-000000000002'

const row = (id: string, questionId = Q1) => ({
  id,
  question_id: questionId,
  user_id: 'u-1',
  body: `body ${id}`,
  created_at: '2026-11-20T09:41:07Z',
  users: { full_name: 'Alice', role: 'student' },
})
const ids = (list: { id: string }[]) => list.map((c) => c.id)

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const list = (rows: unknown[]) => reply(200, { comments: rows })

const fetchMock = vi.fn()
const reload = vi.fn()

const flush = () => act(async () => {})

beforeEach(() => {
  vi.resetAllMocks()
  _resetRunnerExit()
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  _resetRunnerExit()
})

async function mountLoaded(rows: unknown[]) {
  fetchMock.mockResolvedValueOnce(list(rows))
  const hook = renderHook(({ q }) => useComments(q), { initialProps: { q: Q1 } })
  await act(async () => {
    hook.result.current.load()
  })
  await flush()
  return hook
}

describe('useComments', () => {
  it('starts with an empty list and reads nothing when it mounts', () => {
    const { result } = renderHook(() => useComments(Q1))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.current.comments).toEqual([])
    expect(result.current.isLoading).toBe(false)
  })

  it('reads nothing when the question changes', () => {
    const { rerender } = renderHook(({ q }) => useComments(q), { initialProps: { q: Q1 } })
    rerender({ q: Q2 })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('ignores a post that succeeds after the question changed, and still returns true', async () => {
    const post = deferred<unknown>()
    m.createComment.mockReturnValue(post.promise)
    const { result, rerender } = renderHook(({ q }) => useComments(q), { initialProps: { q: Q1 } })
    let outcome: unknown
    let pending!: Promise<unknown>
    act(() => {
      pending = result.current.addComment('hello').then((v: unknown) => {
        outcome = v
      })
    })
    rerender({ q: Q2 })
    await act(async () => {
      post.resolve({ success: true, comment: row('new') })
      await pending
    })
    expect(outcome).toBe(true)
    expect(result.current.comments).toEqual([])
  })

  it('keeps the error unchanged when a post fails after the question changed, and still returns false', async () => {
    const post = deferred<unknown>()
    m.createComment.mockReturnValue(post.promise)
    const { result, rerender } = renderHook(({ q }) => useComments(q), { initialProps: { q: Q1 } })
    const before = result.current.error
    let outcome: unknown
    let pending!: Promise<unknown>
    act(() => {
      pending = result.current.addComment('hello').then((v: unknown) => {
        outcome = v
      })
    })
    rerender({ q: Q2 })
    await act(async () => {
      post.resolve({ success: false, error: 'Failed to create comment' })
      await pending
    })
    expect(outcome).toBe(false)
    expect(result.current.error).toBe(before)
  })

  it('keeps the error unchanged when a delete fails after the question changed', async () => {
    const del = deferred<unknown>()
    m.deleteComment.mockReturnValue(del.promise)
    const { result, rerender } = await mountLoaded([row('a')])
    const before = result.current.error
    let pending!: Promise<unknown>
    act(() => {
      pending = result.current.removeComment('a')
    })
    rerender({ q: Q2 })
    await act(async () => {
      del.resolve({ success: false, error: 'Failed to delete comment' })
      await pending
    })
    expect(result.current.error).toBe(before)
  })

  it('shows one copy of a comment when the list is reopened while the post is in flight', async () => {
    const post = deferred<unknown>()
    m.createComment.mockReturnValue(post.promise)
    const { result } = await mountLoaded([])
    let pending!: Promise<unknown>
    act(() => {
      pending = result.current.addComment('hello')
    })
    fetchMock.mockResolvedValueOnce(list([row('new')]))
    await act(async () => {
      result.current.load()
    })
    await flush()
    await act(async () => {
      post.resolve({ success: true, comment: row('new') })
      await pending
    })
    expect(ids(result.current.comments)).toEqual(['new'])
  })

  it('keeps a deleted comment away when the delete overlaps a read that still lists it', async () => {
    const { result } = await mountLoaded([row('a'), row('b')])
    const stale = deferred<Response>()
    fetchMock.mockReturnValueOnce(stale.promise)
    fetchMock.mockResolvedValueOnce(list([row('b')]))
    act(() => {
      result.current.load()
    })
    m.deleteComment.mockResolvedValue({ success: true })
    await act(async () => {
      await result.current.removeComment('a')
    })
    await act(async () => {
      stale.resolve(list([row('a'), row('b')]))
    })
    await flush()
    expect(ids(result.current.comments)).toEqual(['b'])
  })

  it('keeps a posted comment when the post overlaps a read and the restarted read fails', async () => {
    const { result } = await mountLoaded([])
    const stale = deferred<Response>()
    fetchMock.mockReturnValueOnce(stale.promise)
    fetchMock.mockResolvedValueOnce(reply(500, { error: 'server_error' }))
    act(() => {
      result.current.load()
    })
    m.createComment.mockResolvedValue({ success: true, comment: row('new') })
    await act(async () => {
      await result.current.addComment('hello')
    })
    await act(async () => {
      stale.resolve(list([]))
    })
    await flush()
    expect(ids(result.current.comments)).toEqual(['new'])
  })

  it('does not read again after a post when no read is in flight', async () => {
    const { result } = await mountLoaded([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    m.createComment.mockResolvedValue({ success: true, comment: row('new') })
    await act(async () => {
      await result.current.addComment('hello')
    })
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(ids(result.current.comments)).toEqual(['new'])
  })

  it('marks the runner exiting before it reloads the page on 403', async () => {
    let exitingAtReload: boolean | undefined
    reload.mockImplementation(() => {
      exitingAtReload = isRunnerExiting()
    })
    fetchMock.mockResolvedValue(reply(403, { error: 'consent_required' }))
    const { result } = renderHook(() => useComments(Q1))
    await act(async () => {
      result.current.load()
    })
    await flush()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(exitingAtReload).toBe(true)
  })
})
