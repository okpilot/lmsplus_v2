import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import { useTopicTree } from './use-topic-tree'

const { mockFetch, mockCapture } = vi.hoisted(() => ({ mockFetch: vi.fn(), mockCapture: vi.fn() }))
vi.mock('@sentry/nextjs', () => ({
  captureException: (...args: unknown[]) => mockCapture(...args),
}))

const reload = vi.fn()
const SUBJECT_ID = '00000000-0000-4000-a000-000000000001'
const OTHER_SUBJECT_ID = '00000000-0000-4000-a000-000000000002'
const TOPIC_A: TopicWithSubtopics = {
  id: 't-a',
  code: 'A',
  name: 'A',
  questionCount: 1,
  subtopics: [],
}

const res = (status: number, data: unknown = {}) =>
  ({ ok: status === 200, status, json: async () => data }) as Response
const okTree = () => res(200, { topics: [TOPIC_A] })

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', mockFetch)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload },
  })
  mockFetch.mockResolvedValue(okTree())
})
afterEach(() => vi.unstubAllGlobals())

async function load(r: ReturnType<typeof setup>) {
  await act(async () => {
    r.result.current.loadTopics(SUBJECT_ID)
  })
  await waitFor(() => expect(mockFetch).toHaveBeenCalled())
  await act(async () => {})
}
async function retry(r: ReturnType<typeof setup>) {
  await act(async () => {
    r.result.current.retryTopics(SUBJECT_ID)
  })
  await act(async () => {})
}
const setup = () => renderHook(() => useTopicTree())

async function loadOther(r: ReturnType<typeof setup>, id: string) {
  await act(async () => {
    r.result.current.loadTopics(id)
  })
  await act(async () => {})
}

describe('useTopicTree — a 401 or 403 reloads only on Try again', () => {
  it.each([
    ['401', res(401, { error: 'unauthenticated' })],
    ['403', res(403, { error: 'consent_required' })],
  ])('shows the failed state without reloading or logging on a %s answer', async (_n, answer) => {
    mockFetch.mockResolvedValue(answer)
    const r = setup()
    await load(r)

    expect(r.result.current.topicsFailed).toBe(true)
    expect(r.result.current.isPending).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it.each([
    ['401', res(401, { error: 'unauthenticated' })],
    ['403', res(403, { error: 'consent_required' })],
  ])(
    'reloads the page and fetches nothing when Try again follows a %s answer',
    async (_n, answer) => {
      mockFetch.mockResolvedValue(answer)
      const r = setup()
      await load(r)
      await retry(r)

      expect(reload).toHaveBeenCalledTimes(1)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    },
  )

  it('fetches again without reloading when a later load of another subject ended in a 500 after a 401', async () => {
    mockFetch.mockResolvedValueOnce(res(401, { error: 'unauthenticated' }))
    const r = setup()
    await load(r)
    mockFetch.mockResolvedValueOnce(okTree())
    await loadOther(r, OTHER_SUBJECT_ID)

    expect(r.result.current.topics).toEqual([TOPIC_A])
    expect(r.result.current.topicsFailed).toBe(false)
    expect(reload).not.toHaveBeenCalled()

    mockFetch.mockResolvedValueOnce(res(500))
    await loadOther(r, OTHER_SUBJECT_ID)
    expect(r.result.current.topicsFailed).toBe(true)
    mockFetch.mockClear()
    mockFetch.mockResolvedValueOnce(okTree())
    await act(async () => {
      r.result.current.retryTopics(OTHER_SUBJECT_ID)
    })
    await act(async () => {})

    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('fetches again without reloading when a 401 was superseded by a newer load that failed with 500', async () => {
    let resolveFirst: (v: Response) => void = () => undefined
    mockFetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFirst = resolve
      }),
    )
    const r = setup()
    await act(async () => {
      r.result.current.loadTopics(SUBJECT_ID)
    })
    mockFetch.mockResolvedValueOnce(res(500))
    await act(async () => {
      r.result.current.loadTopics(OTHER_SUBJECT_ID)
    })
    await act(async () => {
      resolveFirst(res(401, { error: 'unauthenticated' }))
    })
    await act(async () => {})

    expect(r.result.current.topicsFailed).toBe(true)
    mockFetch.mockResolvedValueOnce(okTree())
    await act(async () => {
      r.result.current.retryTopics(OTHER_SUBJECT_ID)
    })
    await act(async () => {})

    expect(mockFetch).toHaveBeenCalledTimes(3)
    expect(reload).not.toHaveBeenCalled()
  })

  it('leaves the failed state and shows the tree when Try again gets a 200 after a 500', async () => {
    const r = setup()
    mockFetch.mockResolvedValueOnce(res(500))
    await load(r)
    await retry(r)

    expect(r.result.current.topicsFailed).toBe(false)
    expect(r.result.current.topics).toEqual([TOPIC_A])
  })
})
