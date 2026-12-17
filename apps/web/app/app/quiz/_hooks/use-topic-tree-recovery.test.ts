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

describe('useTopicTree — session recovery over the topics route', () => {
  it('reloads the page once on a 403 answer and does not show the failed state', async () => {
    mockFetch.mockResolvedValue(res(403, { error: 'consent_required' }))
    const r = setup()
    await load(r)

    expect(reload).toHaveBeenCalledTimes(1)
    expect(r.result.current.topicsFailed).toBe(false)
  })

  it('does not reload a second time on a later 403 and shows the failed state instead', async () => {
    mockFetch.mockResolvedValue(res(403, { error: 'consent_required' }))
    const r = setup()
    await load(r)
    await retry(r)

    expect(reload).toHaveBeenCalledTimes(1)
    expect(r.result.current.topicsFailed).toBe(true)
  })

  it('shows the failed state on one 401 answer without reloading', async () => {
    mockFetch.mockResolvedValue(res(401, { error: 'unauthenticated' }))
    const r = setup()
    await load(r)

    expect(reload).not.toHaveBeenCalled()
    expect(r.result.current.topicsFailed).toBe(true)
  })

  it('reloads once on the second consecutive 401 answer', async () => {
    mockFetch.mockResolvedValue(res(401, { error: 'unauthenticated' }))
    const r = setup()
    await load(r)
    await retry(r)

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload again on a third consecutive 401 answer', async () => {
    mockFetch.mockResolvedValue(res(401, { error: 'unauthenticated' }))
    const r = setup()
    await load(r)
    await retry(r)
    await retry(r)

    expect(reload).toHaveBeenCalledTimes(1)
    expect(r.result.current.topicsFailed).toBe(true)
  })

  it('counts only consecutive 401 answers: a 200 between two of them resets the count', async () => {
    const r = setup()
    mockFetch.mockResolvedValueOnce(res(401))
    await load(r)
    mockFetch.mockResolvedValueOnce(okTree())
    await retry(r)
    mockFetch.mockResolvedValueOnce(res(401))
    await retry(r)

    expect(reload).not.toHaveBeenCalled()
  })

  it('counts only consecutive 401 answers: a 500 between two of them resets the count', async () => {
    const r = setup()
    mockFetch.mockResolvedValueOnce(res(401))
    await load(r)
    mockFetch.mockResolvedValueOnce(res(500))
    await retry(r)
    mockFetch.mockResolvedValueOnce(res(401))
    await retry(r)

    expect(reload).not.toHaveBeenCalled()
  })

  it('leaves the failed state and shows the tree when Try again gets a 200 after a 401', async () => {
    const r = setup()
    mockFetch.mockResolvedValueOnce(res(401))
    await load(r)
    await retry(r)

    expect(r.result.current.topicsFailed).toBe(false)
    expect(r.result.current.topics).toEqual([TOPIC_A])
  })
})
