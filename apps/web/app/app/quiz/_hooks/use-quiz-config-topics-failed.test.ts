import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const { mockFetchTopicsWithSubtopics } = vi.hoisted(() => ({
  mockFetchTopicsWithSubtopics: vi.fn(),
}))

// The topic read is GET /api/quiz/topics?subjectId=<id>; the mock stands in for its outcome:
// an array = 200 { topics }, null = 500, a rejection = a thrown fetch.
vi.stubGlobal('fetch', async (url: string) => {
  const subjectId = new URL(url, 'http://localhost').searchParams.get('subjectId')
  const result = await mockFetchTopicsWithSubtopics(subjectId)
  return result === null
    ? { ok: false, status: 500, json: async () => ({ error: 'server_error' }) }
    : { ok: true, status: 200, json: async () => ({ topics: result }) }
})
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('../actions/start', () => ({ startQuizSession: vi.fn() }))
vi.mock('./use-quiz-start', () => ({
  useQuizStart: () => ({ loading: false, error: null, handleStart: vi.fn() }),
}))
vi.mock('./use-filtered-count', () => ({
  useFilteredCount: () => ({
    filteredCount: null,
    filteredByTopic: null,
    filteredBySubtopic: null,
    isFilterPending: false,
    authError: false,
    countError: false,
    refetch: vi.fn(),
    reset: vi.fn(),
  }),
}))

// ---- Subject under test ---------------------------------------------------

import { useQuizConfig } from './use-quiz-config'

// ---- Fixtures -------------------------------------------------------------

const SUBJECT_ID = '00000000-0000-4000-a000-000000000001'
const SUBJECTS = [{ id: SUBJECT_ID, name: 'VFR RT', code: 'RT', short: 'RT', questionCount: 0 }]
const TOPIC = { id: 't1', code: '01', name: 'T1', questionCount: 5, subtopics: [] }

beforeEach(() => {
  vi.resetAllMocks()
  mockFetchTopicsWithSubtopics.mockResolvedValue([TOPIC])
})

describe('useQuizConfig — seeded topic failure', () => {
  const options = {
    subjects: SUBJECTS,
    initialSubjectId: SUBJECT_ID,
    initialMode: 'study' as const,
    initialTopics: [],
    initialTopicsFailed: true,
  }

  it('exposes the seeded failure on config.topicTree.topicsFailed', () => {
    const { result } = renderHook(() => useQuizConfig(options))
    expect(result.current.topicTree.topicsFailed).toBe(true)
  })

  it('retries the locked subject through config.topicTree.retryTopics and clears the failure', async () => {
    const { result } = renderHook(() => useQuizConfig(options))
    await act(async () => result.current.topicTree.retryTopics(SUBJECT_ID))

    expect(mockFetchTopicsWithSubtopics).toHaveBeenCalledWith(SUBJECT_ID)
    expect(result.current.topicTree.topicsFailed).toBe(false)
    expect(result.current.topicTree.topics).toEqual([TOPIC])
  })
})
