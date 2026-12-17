import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockCreateComment, mockDeleteComment } = vi.hoisted(() => ({
  mockCreateComment: vi.fn(),
  mockDeleteComment: vi.fn(),
}))
vi.mock('../../actions/comments', () => ({
  createComment: (...a: unknown[]) => mockCreateComment(...a),
  deleteComment: (...a: unknown[]) => mockDeleteComment(...a),
}))

import { useQuizActiveTab } from './use-quiz-active-tab'

const Q1 = '00000000-0000-4000-8000-000000000001'
const Q2 = '00000000-0000-4000-8000-000000000002'
const LOAD_ERROR = 'Failed to load comments.'

const comment = (id: string, body = 'Hello', question = Q1) => ({
  id,
  question_id: question,
  user_id: 'user-1',
  body,
  created_at: '2026-03-11T00:00:00Z',
  users: { full_name: 'Alice', role: 'student' },
})
const reply = (status: number, body: unknown = {}) => ({ status, json: async () => body })
const ok = (...rows: ReturnType<typeof comment>[]) => reply(200, { comments: rows })

const fetchMock = vi.fn()
const reload = vi.fn()

function setup() {
  return renderHook(({ i, q }) => useQuizActiveTab(i, q), { initialProps: { i: 0, q: Q1 } })
}
async function open(r: ReturnType<typeof setup>['result']) {
  await act(async () => {
    r.current.setActiveTab('comments')
  })
}
async function leave(r: ReturnType<typeof setup>['result']) {
  await act(async () => {
    r.current.setActiveTab('question')
  })
}
const urlOf = (call: number) => String(fetchMock.mock.calls[call]?.[0])

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload },
  })
})

describe('comments loaded by the tab change', () => {
  it('reads nothing while the student stays on the question', () => {
    const { result } = setup()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.current.comments.comments).toEqual([])
  })

  it('reads nothing when another tab opens', async () => {
    const { result } = setup()
    await act(async () => {
      result.current.setActiveTab('explanation')
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('loads the list of the question when the comments tab opens', async () => {
    fetchMock.mockResolvedValue(ok(comment('c-1'), comment('c-2', 'Second')))
    const { result } = setup()
    await open(result)
    await waitFor(() => expect(result.current.comments.isLoading).toBe(false))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(urlOf(0)).toBe(`/api/quiz/comments?questionId=${Q1}`)
    expect(result.current.activeTab).toBe('comments')
    expect(result.current.comments.comments.map((c) => c.id)).toEqual(['c-1', 'c-2'])
    expect(result.current.comments.error).toBeNull()
  })

  it('shows loading until the read answers', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}))
    const { result } = setup()
    await open(result)
    expect(result.current.comments.isLoading).toBe(true)
  })

  it('does not reload when the open tab is clicked again', async () => {
    fetchMock.mockResolvedValue(ok(comment('c-1')))
    const { result } = setup()
    await open(result)
    await waitFor(() => expect(result.current.comments.isLoading).toBe(false))
    await open(result)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reloads when the tab is left and opened again', async () => {
    fetchMock.mockResolvedValueOnce(ok(comment('c-1')))
    fetchMock.mockResolvedValueOnce(ok(comment('c-1'), comment('c-2')))
    const { result } = setup()
    await open(result)
    await waitFor(() => expect(result.current.comments.comments).toHaveLength(1))
    await leave(result)
    await open(result)
    await waitFor(() => expect(result.current.comments.comments).toHaveLength(2))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('failed reads', () => {
  it.each([
    ['a 500 answer', () => fetchMock.mockResolvedValue(reply(500, { error: 'server_error' }))],
    ['a network failure', () => fetchMock.mockRejectedValue(new Error('offline'))],
    [
      'an answer of the wrong shape',
      () => fetchMock.mockResolvedValue(reply(200, { comments: 'x' })),
    ],
  ])('shows the load error after %s', async (_n, arrange) => {
    arrange()
    const { result } = setup()
    await open(result)
    await waitFor(() => expect(result.current.comments.error).toBe(LOAD_ERROR))
    expect(result.current.comments.comments).toEqual([])
    expect(result.current.comments.isLoading).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads the page once on a 403, however many 403s follow', async () => {
    fetchMock.mockResolvedValue(reply(403, { error: 'consent_required' }))
    const { result } = setup()
    await open(result)
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    await leave(result)
    await open(result)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('shows an error text on the first 401 and does not reload', async () => {
    fetchMock.mockResolvedValue(reply(401, { error: 'unauthenticated' }))
    const { result } = setup()
    await open(result)
    await waitFor(() => expect(result.current.comments.error).toEqual(expect.any(String)))
    expect(result.current.comments.comments).toEqual([])
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads the page on the second consecutive 401', async () => {
    fetchMock.mockResolvedValue(reply(401, { error: 'unauthenticated' }))
    const { result } = setup()
    await open(result)
    await waitFor(() => expect(result.current.comments.isLoading).toBe(false))
    await leave(result)
    await open(result)
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('does not count a 401 that a good read separates from the next 401', async () => {
    fetchMock.mockResolvedValueOnce(reply(401))
    fetchMock.mockResolvedValueOnce(ok(comment('c-1')))
    fetchMock.mockResolvedValueOnce(reply(401))
    const { result } = setup()
    for (let n = 0; n < 3; n++) {
      await open(result)
      await waitFor(() => expect(result.current.comments.isLoading).toBe(false))
      await leave(result)
    }
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('question change', () => {
  it('drops a late result of the previous question, aborts its read and starts no new read', async () => {
    let resolveFirst: (v: unknown) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise((res) => (resolveFirst = res)))
    const { result, rerender } = setup()
    await open(result)
    const init = fetchMock.mock.calls[0]?.[1] as { signal: AbortSignal } | undefined
    const signal = init?.signal

    rerender({ i: 1, q: Q2 })
    expect(signal?.aborted).toBe(true)
    expect(result.current.activeTab).toBe('question')
    expect(result.current.comments.comments).toEqual([])
    expect(result.current.comments.isLoading).toBe(false)

    await act(async () => {
      resolveFirst(ok(comment('c-stale', 'Stale')))
    })
    expect(result.current.comments.comments).toEqual([])
    expect(result.current.comments.error).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('clears a loaded list at once when the question changes', async () => {
    fetchMock.mockResolvedValue(ok(comment('c-1')))
    const { result, rerender } = setup()
    await open(result)
    await waitFor(() => expect(result.current.comments.comments).toHaveLength(1))
    rerender({ i: 1, q: Q2 })
    expect(result.current.comments.comments).toEqual([])
    expect(result.current.activeTab).toBe('question')
  })
})

describe('posting and deleting', () => {
  it('shows a posted comment at the end of the list', async () => {
    fetchMock.mockResolvedValue(ok(comment('c-1')))
    mockCreateComment.mockResolvedValue({ success: true, comment: comment('c-new', 'Mine') })
    const { result } = setup()
    await open(result)
    await waitFor(() => expect(result.current.comments.comments).toHaveLength(1))
    let done: boolean | undefined
    await act(async () => {
      done = await result.current.comments.addComment('Mine')
    })
    expect(done).toBe(true)
    expect(result.current.comments.comments.map((c) => c.id)).toEqual(['c-1', 'c-new'])
  })

  it('removes a deleted comment from the list', async () => {
    fetchMock.mockResolvedValue(ok(comment('c-1'), comment('c-2')))
    mockDeleteComment.mockResolvedValue({ success: true })
    const { result } = setup()
    await open(result)
    await waitFor(() => expect(result.current.comments.comments).toHaveLength(2))
    await act(async () => {
      await result.current.comments.removeComment('c-1')
    })
    expect(result.current.comments.comments.map((c) => c.id)).toEqual(['c-2'])
  })

  it('keeps the list and shows the error when the delete fails', async () => {
    fetchMock.mockResolvedValue(ok(comment('c-1')))
    mockDeleteComment.mockResolvedValue({ success: false, error: 'Comment not found or not owned' })
    const { result } = setup()
    await open(result)
    await waitFor(() => expect(result.current.comments.comments).toHaveLength(1))
    await act(async () => {
      await result.current.comments.removeComment('c-1')
    })
    expect(result.current.comments.comments).toHaveLength(1)
    expect(result.current.comments.error).toBe('Comment not found or not owned')
  })
})
