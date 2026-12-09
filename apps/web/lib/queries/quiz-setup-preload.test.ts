import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSubjects, mockTrees, mockCounts, mockCapture, mockRethrow } = vi.hoisted(() => ({
  mockCapture: vi.fn(),
  mockRethrow: vi.fn(),
  mockSubjects: vi.fn(),
  mockTrees: vi.fn(),
  mockCounts: vi.fn(),
}))

vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }))
vi.mock('next/navigation', () => ({ unstable_rethrow: mockRethrow }))
vi.mock('./quiz-subject-queries', () => ({ getSubjectsWithCounts: () => mockSubjects() }))
vi.mock('./quiz-topic-trees', () => ({ getAllTopicTrees: () => mockTrees() }))
vi.mock('./discovery-counts', () => ({ getDiscoveryCounts: () => mockCounts() }))

import { loadQuizSetupPreload } from './quiz-setup-preload'

const TREE = [{ id: 't1', code: '010', name: 'T', questionCount: 3, subtopics: [] }]
const COUNT = { count: 3, byTopic: { t1: 3 }, bySubtopic: {} }

let errorSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.resetAllMocks()
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  mockSubjects.mockResolvedValue([{ id: 's1' }, { id: 's2' }])
  mockTrees.mockResolvedValue({ s1: TREE, s2: TREE, rt: TREE })
  mockCounts.mockResolvedValue({ s1: { '': COUNT }, s2: { '': COUNT } })
})

describe('loadQuizSetupPreload', () => {
  it('returns the topic trees and counts of the pickable subjects', async () => {
    const preload = await loadQuizSetupPreload()

    expect(Object.keys(preload.topicsBySubject).sort()).toEqual(['s1', 's2'])
    expect(Object.keys(preload.discoveryCounts).sort()).toEqual(['s1', 's2'])
    expect(preload.discoveryCounts.s1?.['']).toEqual(COUNT)
  })

  it('leaves out topic trees of subjects that are not in the picker list', async () => {
    const preload = await loadQuizSetupPreload()

    expect(Object.keys(preload.topicsBySubject).sort()).toEqual(['s1', 's2'])
  })

  it('resolves empty and logs when the topic trees fail', async () => {
    mockTrees.mockRejectedValue(new Error('trees down'))

    const preload = await loadQuizSetupPreload()

    expect(preload.topicsBySubject).toEqual({})
    expect(Object.keys(preload.discoveryCounts)).toEqual(['s1', 's2'])
    expect(errorSpy).toHaveBeenCalledWith(
      '[quizSetupPreload] topic trees failed:',
      expect.any(Error),
    )
  })

  it('resolves empty and logs when the counts fail', async () => {
    mockCounts.mockRejectedValue(new Error('counts down'))

    const preload = await loadQuizSetupPreload()

    expect(preload.discoveryCounts).toEqual({})
    expect(Object.keys(preload.topicsBySubject)).toEqual(['s1', 's2'])
    expect(errorSpy).toHaveBeenCalledWith('[quizSetupPreload] counts failed:', expect.any(Error))
  })

  it('resolves empty on both maps when every read rejects', async () => {
    mockSubjects.mockRejectedValue(new Error('subjects down'))
    mockTrees.mockRejectedValue(new Error('trees down'))
    mockCounts.mockRejectedValue(new Error('counts down'))

    await expect(loadQuizSetupPreload()).resolves.toEqual({
      topicsBySubject: {},
      discoveryCounts: {},
    })
    expect(errorSpy).toHaveBeenCalledWith('[quizSetupPreload] subjects failed:', expect.any(Error))
  })

  it('reports a topic trees failure to Sentry with the original error', async () => {
    const err = new Error('trees down')
    mockTrees.mockRejectedValue(err)

    const preload = await loadQuizSetupPreload()

    expect(preload.topicsBySubject).toEqual({})
    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockCapture).toHaveBeenCalledWith(err)
  })

  it('logs a counts failure without reporting it to Sentry and falls back to empty counts', async () => {
    mockCounts.mockRejectedValue(new Error('counts down'))

    const preload = await loadQuizSetupPreload()

    expect(preload.discoveryCounts).toEqual({})
    expect(errorSpy).toHaveBeenCalledWith('[quizSetupPreload] counts failed:', expect.any(Error))
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it('reports once when the topic trees and the counts reject with the same error', async () => {
    const err = new Error('shared down')
    mockTrees.mockRejectedValue(err)
    mockCounts.mockRejectedValue(err)

    await loadQuizSetupPreload()

    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockCapture).toHaveBeenCalledWith(err)
  })

  it('logs but does not report a subjects failure to Sentry', async () => {
    mockSubjects.mockRejectedValue(new Error('subjects down'))

    await loadQuizSetupPreload()

    expect(errorSpy).toHaveBeenCalledWith('[quizSetupPreload] subjects failed:', expect.any(Error))
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it('rejects with a Next control-flow error without logging or reporting it', async () => {
    const flow = new Error('NEXT_REDIRECT')
    mockRethrow.mockImplementation(() => {
      throw flow
    })
    mockTrees.mockRejectedValue(flow)

    await expect(loadQuizSetupPreload()).rejects.toBe(flow)
    expect(mockCapture).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('reports nothing to Sentry when every read succeeds', async () => {
    await loadQuizSetupPreload()

    expect(mockCapture).not.toHaveBeenCalled()
  })
})
