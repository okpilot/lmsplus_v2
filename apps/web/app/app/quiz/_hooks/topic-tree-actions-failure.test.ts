import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import { createTopicTreeActions } from './topic-tree-actions'

const { mockFetch, mockCapture } = vi.hoisted(() => ({
  mockFetch: vi.fn(),
  mockCapture: vi.fn(),
}))

vi.mock('@sentry/nextjs', () => ({
  captureException: (...args: unknown[]) => mockCapture(...args),
}))

const SUBJECT_ID = '00000000-0000-4000-a000-000000000001'
const URL_S1 = `/api/quiz/topics?subjectId=${SUBJECT_ID}`
const TOPIC_A: TopicWithSubtopics = {
  id: 't-a',
  code: 'A',
  name: 'A',
  questionCount: 1,
  subtopics: [{ id: 'st-a1', code: 'A1', name: 'A1', questionCount: 1 }],
}

const res = (status: number, data: unknown = {}) =>
  ({ ok: status === 200, status, json: async () => data }) as Response
const okTree = (topics: TopicWithSubtopics[] = [TOPIC_A]) => res(200, { topics })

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
    reloadOnRetry: { current: false },
    startTransition: (cb: () => Promise<void> | void) => {
      void cb()
    },
    ...overrides,
  }
}

function deferred() {
  let resolve!: (v: Response) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<Response>((r, j) => {
    resolve = r
    reject = j
  })
  promise.catch(() => {})
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', mockFetch)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  mockFetch.mockResolvedValue(okTree())
})

describe('createTopicTreeActions — load over the topics route', () => {
  it('reads GET /api/quiz/topics?subjectId= with no-store caching', async () => {
    const { loadTopics } = createTopicTreeActions(makeDeps())
    await loadTopics(SUBJECT_ID)

    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(mockFetch.mock.calls[0]?.[0]).toBe(URL_S1)
    expect(mockFetch.mock.calls[0]?.[1]).toMatchObject({ cache: 'no-store' })
  })

  it('shows the loaded tree with everything checked on a 200 answer', async () => {
    const setTopics = vi.fn()
    const setCheckedTopics = vi.fn()
    const setCheckedSubtopics = vi.fn()
    const setTopicsFailed = vi.fn()
    const { loadTopics } = createTopicTreeActions(
      makeDeps({ setTopics, setCheckedTopics, setCheckedSubtopics, setTopicsFailed }),
    )
    await loadTopics(SUBJECT_ID)

    expect(setTopics).toHaveBeenLastCalledWith([TOPIC_A])
    expect(setCheckedTopics).toHaveBeenLastCalledWith(new Set(['t-a']))
    expect(setCheckedSubtopics).toHaveBeenLastCalledWith(new Set(['st-a1']))
    expect(setTopicsFailed).toHaveBeenLastCalledWith(false)
  })

  it.each([
    ['400', res(400, { error: 'invalid_input' }), 1],
    ['404', res(404), 1],
    ['500', res(500, { error: 'server_error' }), 0],
  ])(
    'enters the failed state and clears the checks on a %s answer',
    async (_n, answer, captures) => {
      mockFetch.mockResolvedValue(answer)
      const setTopicsFailed = vi.fn()
      const setCheckedTopics = vi.fn()
      const setCheckedSubtopics = vi.fn()
      const setLoading = vi.fn()
      const { loadTopics } = createTopicTreeActions(
        makeDeps({ setTopicsFailed, setCheckedTopics, setCheckedSubtopics, setLoading }),
      )
      await loadTopics(SUBJECT_ID)

      expect(setTopicsFailed).toHaveBeenLastCalledWith(true)
      expect(setCheckedTopics).toHaveBeenLastCalledWith(new Set())
      expect(setCheckedSubtopics).toHaveBeenLastCalledWith(new Set())
      expect(setLoading).toHaveBeenLastCalledWith(false)
      expect(mockCapture).toHaveBeenCalledTimes(captures)
    },
  )

  it.each([
    ['502', res(502)],
    ['504', res(504, { error: 'gateway_timeout' })],
    ['500 with another body', res(500, { error: 'other' })],
    ['500 with an empty body', res(500)],
  ])('reports a %s answer once and enters the failed state', async (_n, answer) => {
    mockFetch.mockResolvedValue(answer)
    const setTopicsFailed = vi.fn()
    const { loadTopics } = createTopicTreeActions(makeDeps({ setTopicsFailed }))
    await loadTopics(SUBJECT_ID)

    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(console.error).toHaveBeenCalledTimes(1)
    expect(setTopicsFailed).toHaveBeenLastCalledWith(true)
  })

  it('reports the server_error 500 answer neither to Sentry nor to the log', async () => {
    mockFetch.mockResolvedValue(res(500, { error: 'server_error' }))
    const setTopicsFailed = vi.fn()
    const { loadTopics } = createTopicTreeActions(makeDeps({ setTopicsFailed }))
    await loadTopics(SUBJECT_ID)

    expect(setTopicsFailed).toHaveBeenLastCalledWith(true)
    expect(mockCapture).toHaveBeenCalledTimes(0)
  })

  it('treats a 500 whose body is not JSON as a fault and reports it once', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => {
        throw new SyntaxError('bad json')
      },
    })
    const setTopicsFailed = vi.fn()
    const { loadTopics } = createTopicTreeActions(makeDeps({ setTopicsFailed }))
    await loadTopics(SUBJECT_ID)

    expect(setTopicsFailed).toHaveBeenLastCalledWith(true)
    expect(mockCapture).toHaveBeenCalledTimes(1)
  })

  it('does not report a 401 or 403 answer to Sentry', async () => {
    mockFetch.mockResolvedValueOnce(res(401)).mockResolvedValueOnce(res(403))
    const { loadTopics } = createTopicTreeActions(makeDeps())
    await loadTopics(SUBJECT_ID)
    await loadTopics(SUBJECT_ID)

    expect(mockCapture).toHaveBeenCalledTimes(0)
  })

  it('keeps the response body out of the reported error message', async () => {
    mockFetch.mockResolvedValue(res(200, { topics: 'SECRET-BODY' }))
    const { loadTopics } = createTopicTreeActions(makeDeps())
    await loadTopics(SUBJECT_ID)

    const err = mockCapture.mock.calls[0]?.[0]
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).not.toContain('SECRET-BODY')
  })

  it.each([
    ['topics is not an array', { topics: 'x' }],
    ['topics is missing', {}],
    [
      'a topic lacks its subtopics',
      { topics: [{ id: 't', code: 'c', name: 'n', questionCount: 1 }] },
    ],
    [
      'a question count is not a number',
      {
        topics: [{ id: 't', code: 'c', name: 'n', questionCount: 'many', subtopics: [] }],
      },
    ],
  ])('enters the failed state when the 200 body is bad (%s)', async (_n, body) => {
    mockFetch.mockResolvedValue(res(200, body))
    const setTopics = vi.fn()
    const setTopicsFailed = vi.fn()
    const { loadTopics } = createTopicTreeActions(makeDeps({ setTopics, setTopicsFailed }))
    await loadTopics(SUBJECT_ID)

    expect(setTopicsFailed).toHaveBeenLastCalledWith(true)
    expect(setTopics).toHaveBeenLastCalledWith([])
    expect(mockCapture).toHaveBeenCalledTimes(1)
  })

  it('enters the failed state when the body is not JSON', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('bad json')
      },
    })
    const setTopicsFailed = vi.fn()
    const { loadTopics } = createTopicTreeActions(makeDeps({ setTopicsFailed }))
    await loadTopics(SUBJECT_ID)

    expect(setTopicsFailed).toHaveBeenLastCalledWith(true)
  })

  it('reports a thrown fetch to Sentry, logs it and enters the failed state', async () => {
    const error = new TypeError('network down')
    mockFetch.mockRejectedValue(error)
    const setTopicsFailed = vi.fn()
    const setLoading = vi.fn()
    const { loadTopics } = createTopicTreeActions(makeDeps({ setTopicsFailed, setLoading }))
    await loadTopics(SUBJECT_ID)

    expect(mockCapture).toHaveBeenCalledWith(error)
    expect(console.error).toHaveBeenCalled()
    expect(setTopicsFailed).toHaveBeenLastCalledWith(true)
    expect(setLoading).toHaveBeenLastCalledWith(false)
  })

  it('drops a 200 answer once a newer load superseded it', async () => {
    const held = deferred()
    mockFetch.mockReturnValue(held.promise)
    const s = {
      setTopics: vi.fn(),
      setCheckedTopics: vi.fn(),
      setCheckedSubtopics: vi.fn(),
      setLoading: vi.fn(),
      setTopicsFailed: vi.fn(),
    }
    const generation = { current: 0 }
    const { loadTopics } = createTopicTreeActions(makeDeps({ ...s, generation }))
    const pending = loadTopics(SUBJECT_ID)
    s.setLoading.mockClear()
    s.setTopicsFailed.mockClear()
    generation.current++
    held.resolve(okTree())
    await pending

    expect(s.setTopics).not.toHaveBeenCalled()
    expect(s.setCheckedTopics).not.toHaveBeenCalled()
    expect(s.setTopicsFailed).not.toHaveBeenCalled()
    expect(s.setLoading).not.toHaveBeenCalled()
  })

  it('drops a failure answer once a newer load superseded it', async () => {
    const held = deferred()
    mockFetch.mockReturnValue(held.promise)
    const setTopicsFailed = vi.fn()
    const setLoading = vi.fn()
    const generation = { current: 0 }
    const { loadTopics } = createTopicTreeActions(
      makeDeps({ setTopicsFailed, setLoading, generation }),
    )
    const pending = loadTopics(SUBJECT_ID)
    setLoading.mockClear()
    setTopicsFailed.mockClear()
    generation.current++
    held.resolve(res(500))
    await pending

    expect(setTopicsFailed).not.toHaveBeenCalled()
    expect(setLoading).not.toHaveBeenCalled()
  })

  it('neither logs nor reports a thrown fetch once a newer load superseded it', async () => {
    const held = deferred()
    mockFetch.mockReturnValue(held.promise)
    const setTopicsFailed = vi.fn()
    const generation = { current: 0 }
    const { loadTopics } = createTopicTreeActions(makeDeps({ setTopicsFailed, generation }))
    const pending = loadTopics(SUBJECT_ID)
    setTopicsFailed.mockClear()
    generation.current++
    held.reject(new Error('boom'))
    await pending

    expect(mockCapture).not.toHaveBeenCalled()
    expect(console.error).not.toHaveBeenCalled()
    expect(setTopicsFailed).not.toHaveBeenCalled()
  })
})

describe('createTopicTreeActions — retry', () => {
  it('keeps topicsFailed true and sets loading while the retry read is held', async () => {
    const held = deferred()
    mockFetch.mockReturnValue(held.promise)
    const setTopicsFailed = vi.fn()
    const setLoading = vi.fn()
    const { retry } = createTopicTreeActions(makeDeps({ setTopicsFailed, setLoading }))
    const pending = retry(SUBJECT_ID)

    expect(setTopicsFailed).not.toHaveBeenCalledWith(false)
    expect(setLoading).toHaveBeenCalledWith(true)
    held.resolve(okTree())
    await pending
  })

  it('clears topicsFailed when the retry succeeds', async () => {
    const setTopicsFailed = vi.fn()
    const { retry } = createTopicTreeActions(makeDeps({ setTopicsFailed }))
    await retry(SUBJECT_ID)

    expect(setTopicsFailed).toHaveBeenLastCalledWith(false)
  })

  it('leaves topicsFailed true when the retry fails again', async () => {
    mockFetch.mockResolvedValue(res(500))
    const setTopicsFailed = vi.fn()
    const { retry } = createTopicTreeActions(makeDeps({ setTopicsFailed }))
    await retry(SUBJECT_ID)

    expect(setTopicsFailed).not.toHaveBeenCalledWith(false)
    expect(setTopicsFailed).toHaveBeenLastCalledWith(true)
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
    held.resolve(okTree())
    await pending

    expect(setTopics).not.toHaveBeenCalled()
    expect(setTopicsFailed).not.toHaveBeenCalledWith(false)
  })
})
