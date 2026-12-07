import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import { createTopicTreeActions } from './topic-tree-actions'

const { mockFetch, mockCapture, mockRethrow, mockIsStale, mockReload } = vi.hoisted(() => ({
  mockFetch: vi.fn(),
  mockCapture: vi.fn(),
  mockRethrow: vi.fn(),
  mockIsStale: vi.fn(),
  mockReload: vi.fn(),
}))

vi.mock('../actions/lookup', () => ({
  fetchTopicsWithSubtopics: (...args: unknown[]) => mockFetch(...args),
}))
vi.mock('@sentry/nextjs', () => ({
  captureException: (...args: unknown[]) => mockCapture(...args),
}))
vi.mock('next/navigation', () => ({
  unstable_rethrow: (e: unknown) => mockRethrow(e),
}))
vi.mock('@/lib/stale-deployment', () => ({
  isStaleDeploymentError: (e: unknown) => mockIsStale(e),
  reloadOnceForStaleDeployment: () => mockReload(),
}))

const SUBJECT_ID = '00000000-0000-4000-a000-000000000001'
const TOPIC_A: TopicWithSubtopics = {
  id: 't-a',
  code: 'A',
  name: 'A',
  questionCount: 1,
  subtopics: [{ id: 'st-a1', code: 'A1', name: 'A1', questionCount: 1 }],
}

function makeDeps(overrides: Partial<Parameters<typeof createTopicTreeActions>[0]> = {}) {
  return {
    topics: [TOPIC_A],
    checkedTopics: new Set(['t-a']),
    checkedSubtopics: new Set(['st-a1']),
    allSelected: true,
    setTopics: vi.fn(),
    setCheckedTopics: vi.fn(),
    setCheckedSubtopics: vi.fn(),
    setLoading: vi.fn(),
    setTopicsFailed: vi.fn(),
    generation: { current: 0 },
    startTransition: (cb: () => Promise<void> | void) => {
      cb()
    },
    ...overrides,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('createTopicTreeActions — failed load', () => {
  it('clears the checked topics and subtopics when the load returns null', async () => {
    mockFetch.mockResolvedValue(null)
    const setCheckedTopics = vi.fn()
    const setCheckedSubtopics = vi.fn()
    const { loadTopics } = createTopicTreeActions(
      makeDeps({ setCheckedTopics, setCheckedSubtopics }),
    )
    await loadTopics(SUBJECT_ID)

    expect(setCheckedTopics).toHaveBeenLastCalledWith(new Set())
    expect(setCheckedSubtopics).toHaveBeenLastCalledWith(new Set())
  })

  it('reports a rejected load to Sentry and logs it', async () => {
    const error = new Error('boom')
    mockFetch.mockRejectedValue(error)
    const setTopicsFailed = vi.fn()
    const { loadTopics } = createTopicTreeActions(makeDeps({ setTopicsFailed }))
    await loadTopics(SUBJECT_ID)

    expect(mockCapture).toHaveBeenCalledWith(error)
    expect(console.error).toHaveBeenCalled()
    expect(setTopicsFailed).toHaveBeenLastCalledWith(true)
  })

  it('propagates a redirect and sets no failure, topics or loading result', async () => {
    const redirect = new Error('NEXT_REDIRECT')
    mockFetch.mockRejectedValue(redirect)
    mockRethrow.mockImplementation((e: unknown) => {
      throw e
    })
    const setTopicsFailed = vi.fn()
    const setTopics = vi.fn()
    const setLoading = vi.fn()
    let transition!: Promise<void> | void
    const { loadTopics } = createTopicTreeActions(
      makeDeps({
        setTopicsFailed,
        setTopics,
        setLoading,
        startTransition: (cb: () => Promise<void> | void) => {
          transition = cb()
        },
      }),
    )
    loadTopics(SUBJECT_ID)

    await expect(Promise.resolve(transition)).rejects.toBe(redirect)
    expect(setTopicsFailed).not.toHaveBeenCalledWith(true)
    expect(setTopics).not.toHaveBeenCalled()
    expect(setLoading).not.toHaveBeenCalledWith(false)
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it('reloads once on a stale-deployment rejection without Sentry or topicsFailed', async () => {
    mockFetch.mockRejectedValue(new Error('stale'))
    mockIsStale.mockReturnValue(true)
    mockReload.mockReturnValue(true)
    const setTopicsFailed = vi.fn()
    const { loadTopics } = createTopicTreeActions(makeDeps({ setTopicsFailed }))
    await loadTopics(SUBJECT_ID)

    expect(mockReload).toHaveBeenCalledTimes(1)
    expect(mockCapture).not.toHaveBeenCalled()
    expect(setTopicsFailed).not.toHaveBeenCalledWith(true)
  })
})

describe('createTopicTreeActions — retry', () => {
  function deferred() {
    let resolve!: (v: TopicWithSubtopics[] | null) => void
    const promise = new Promise<TopicWithSubtopics[] | null>((r) => {
      resolve = r
    })
    return { promise, resolve }
  }

  it('keeps topicsFailed true and sets loading while the retry fetch is held', async () => {
    const held = deferred()
    mockFetch.mockReturnValue(held.promise)
    const setTopicsFailed = vi.fn()
    const setLoading = vi.fn()
    const { retry } = createTopicTreeActions(makeDeps({ setTopicsFailed, setLoading }))
    const pending = retry(SUBJECT_ID)

    expect(setTopicsFailed).not.toHaveBeenCalledWith(false)
    expect(setLoading).toHaveBeenCalledWith(true)
    held.resolve([TOPIC_A])
    await pending
  })

  it('clears topicsFailed when the retry succeeds', async () => {
    mockFetch.mockResolvedValue([TOPIC_A])
    const setTopicsFailed = vi.fn()
    const { retry } = createTopicTreeActions(makeDeps({ setTopicsFailed }))
    await retry(SUBJECT_ID)

    expect(setTopicsFailed).toHaveBeenLastCalledWith(false)
  })

  it('leaves topicsFailed true when the retry fails again', async () => {
    mockFetch.mockResolvedValue(null)
    const setTopicsFailed = vi.fn()
    const { retry } = createTopicTreeActions(makeDeps({ setTopicsFailed }))
    await retry(SUBJECT_ID)

    expect(setTopicsFailed).not.toHaveBeenCalledWith(false)
  })

  it('changes nothing when a newer load supersedes the retry', async () => {
    const held = deferred()
    mockFetch.mockReturnValue(held.promise)
    const setTopicsFailed = vi.fn()
    const setTopics = vi.fn()
    const generation = { current: 0 }
    const { retry } = createTopicTreeActions(makeDeps({ setTopicsFailed, setTopics, generation }))
    const pending = retry(SUBJECT_ID)
    generation.current++
    held.resolve([TOPIC_A])
    await pending

    expect(setTopics).not.toHaveBeenCalled()
    expect(setTopicsFailed).not.toHaveBeenCalledWith(false)
  })
})

describe('createTopicTreeActions — superseded rejected load', () => {
  function heldRejection() {
    let reject!: (e: unknown) => void
    const promise = new Promise<TopicWithSubtopics[] | null>((_, r) => {
      reject = r
    })
    return { promise, reject }
  }

  function setters() {
    return {
      setTopics: vi.fn(),
      setCheckedTopics: vi.fn(),
      setCheckedSubtopics: vi.fn(),
      setLoading: vi.fn(),
      setTopicsFailed: vi.fn(),
    }
  }

  it('does not reload for a stale-deployment rejection once a newer load superseded it', async () => {
    const held = heldRejection()
    mockFetch.mockReturnValue(held.promise)
    mockIsStale.mockReturnValue(true)
    mockReload.mockReturnValue(true)
    const s = setters()
    const generation = { current: 0 }
    const { loadTopics } = createTopicTreeActions(makeDeps({ ...s, generation }))
    const pending = loadTopics(SUBJECT_ID)
    s.setLoading.mockClear()
    s.setTopicsFailed.mockClear()
    generation.current++
    held.reject(new Error('stale'))
    await pending

    expect(mockReload).not.toHaveBeenCalled()
    expect(mockCapture).not.toHaveBeenCalled()
    expect(s.setTopicsFailed).not.toHaveBeenCalled()
    expect(s.setTopics).not.toHaveBeenCalled()
    expect(s.setLoading).not.toHaveBeenCalled()
  })

  it('does not log or report a plain rejection once a newer load superseded it', async () => {
    const held = heldRejection()
    mockFetch.mockReturnValue(held.promise)
    mockIsStale.mockReturnValue(false)
    const s = setters()
    const generation = { current: 0 }
    const { loadTopics } = createTopicTreeActions(makeDeps({ ...s, generation }))
    const pending = loadTopics(SUBJECT_ID)
    s.setLoading.mockClear()
    s.setTopicsFailed.mockClear()
    generation.current++
    held.reject(new Error('boom'))
    await pending

    expect(mockCapture).not.toHaveBeenCalled()
    expect(console.error).not.toHaveBeenCalled()
    expect(s.setTopicsFailed).not.toHaveBeenCalled()
    expect(s.setTopics).not.toHaveBeenCalled()
    expect(s.setLoading).not.toHaveBeenCalled()
  })

  it('still rethrows a redirect from a superseded load', async () => {
    const held = heldRejection()
    const redirect = new Error('NEXT_REDIRECT')
    mockFetch.mockReturnValue(held.promise)
    mockRethrow.mockImplementation((e: unknown) => {
      throw e
    })
    const generation = { current: 0 }
    let transition!: Promise<void> | void
    const { loadTopics } = createTopicTreeActions(
      makeDeps({
        generation,
        startTransition: (cb: () => Promise<void> | void) => {
          transition = cb()
        },
      }),
    )
    loadTopics(SUBJECT_ID)
    generation.current++
    held.reject(redirect)

    await expect(Promise.resolve(transition)).rejects.toBe(redirect)
    expect(mockRethrow).toHaveBeenCalledWith(redirect)
    expect(mockCapture).not.toHaveBeenCalled()
  })
})
