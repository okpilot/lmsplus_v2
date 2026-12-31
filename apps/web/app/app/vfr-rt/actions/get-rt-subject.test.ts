import { redirect } from 'next/navigation'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import {
  type ChainCall,
  hasDeletedAtFilter,
  recordChainCalls,
} from '@/lib/test-support/record-chain-calls'

// ---- Mocks ----------------------------------------------------------------

const chainLog: ChainCall[] = []

const {
  mockFrom,
  mockGetTopicsWithSubtopics,
  mockGetExamEnabledSubjects,
  mockGetCount,
  mockCapture,
  mockRequireAuthUser,
} = vi.hoisted(() => ({
  mockRequireAuthUser: vi.fn(),
  mockCapture: vi.fn(),
  mockFrom: vi.fn(),
  mockGetTopicsWithSubtopics: vi.fn(),
  mockGetExamEnabledSubjects: vi.fn(),
  mockGetCount: vi.fn(),
}))

vi.mock('@/lib/auth/require-auth-user', () => ({
  requireAuthUser: () => mockRequireAuthUser(),
}))

vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }))

vi.mock('@/lib/queries/exam-subjects', () => ({
  getExamEnabledSubjects: (...args: unknown[]) => mockGetExamEnabledSubjects(...args),
}))

vi.mock('@/lib/queries/vfr-rt-exam-question-count', () => ({
  getVfrRtExamQuestionCount: (...args: unknown[]) => mockGetCount(...args),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    from: (table: string) => recordChainCalls(table, mockFrom(table), chainLog),
  }),
}))

vi.mock('@/lib/queries/quiz-subject-queries', () => ({
  getTopicsWithSubtopics: (...args: unknown[]) => mockGetTopicsWithSubtopics(...args),
}))

// ---- Subject under test ---------------------------------------------------

import { getRtSubjectData } from './get-rt-subject'

// ---- Helpers --------------------------------------------------------------

/** Builds a fluent Supabase query-chain stub that resolves to `returnValue`. */
function buildChain(returnValue: unknown) {
  const awaitable: Record<string, unknown> = {
    // biome-ignore lint/suspicious/noThenProperty: intentional thenable for Supabase chain mock
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
      Promise.resolve(returnValue).then(resolve, reject),
  }
  return new Proxy(awaitable, {
    get(target, prop) {
      if (prop === 'then') return target.then
      return (..._args: unknown[]) => buildChain(returnValue)
    },
  })
}

/** getRtSubjectData for an enrolled student — fails the test on the not-enrolled null. */
async function getEnrolledData() {
  const data = await getRtSubjectData()
  if (!data) throw new Error('expected RT subject data')
  return data
}

// ---- Fixtures -------------------------------------------------------------

const SUBJECT_ID = '00000000-0000-4000-a000-000000000001'

const TOPIC: TopicWithSubtopics = {
  id: 't-1',
  code: 'P1',
  name: 'Topic 1',
  questionCount: 5,
  subtopics: [],
}

// ---- Lifecycle ------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
  chainLog.length = 0
  mockRequireAuthUser.mockResolvedValue({ id: 'u1', email: null })
  mockGetTopicsWithSubtopics.mockResolvedValue([TOPIC])
  mockGetExamEnabledSubjects.mockResolvedValue([])
  mockGetCount.mockResolvedValue(null)
})

// ---- Sign-in --------------------------------------------------------------

describe('getRtSubjectData — sign-in check', () => {
  it('sends a signed-out caller to the login page before any read', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))
    mockRequireAuthUser.mockImplementation(async () => redirect('/'))

    await expect(getRtSubjectData()).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_REDIRECT'),
    })
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockGetExamEnabledSubjects).not.toHaveBeenCalled()
  })
})

// ---- Happy path -----------------------------------------------------------

describe('getRtSubjectData — happy path', () => {
  it('returns the subject id when the lookup succeeds', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))

    const result = await getEnrolledData()

    expect(result.id).toBe(SUBJECT_ID)
  })

  it('queries the easa_subjects table for the RT subject code', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))

    await getRtSubjectData()

    expect(mockFrom).toHaveBeenCalledWith('easa_subjects')
  })

  it('returns the topics fetched for the subject', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))

    const result = await getEnrolledData()

    expect(mockGetTopicsWithSubtopics).toHaveBeenCalledWith(SUBJECT_ID)
    expect(result.topics).toEqual([TOPIC])
  })

  it('returns a single RT subject option carrying the total question count', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))

    const result = await getEnrolledData()

    expect(result.subjects).toEqual([
      { id: SUBJECT_ID, code: 'RT', name: 'VFR RT', short: 'RT', questionCount: 5 },
    ])
  })

  it('reports topicsFailed false when the topics fetch succeeds', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))

    const result = await getEnrolledData()

    expect(result.topicsFailed).toBe(false)
  })

  it('degrades to empty topics with topicsFailed true and reports to Sentry when the topics fetch fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('topics query failed')
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))
    mockGetTopicsWithSubtopics.mockRejectedValue(error)

    const result = await getEnrolledData()

    expect(result.id).toBe(SUBJECT_ID)
    expect(result.topics).toEqual([])
    expect(result.subjects).toEqual([
      { id: SUBJECT_ID, code: 'RT', name: 'VFR RT', short: 'RT', questionCount: 0 },
    ])
    expect(result.topicsFailed).toBe(true)
    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockCapture).toHaveBeenCalledWith(error)
  })

  it('lets a redirect from the topics fetch through instead of degrading', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))
    mockGetTopicsWithSubtopics.mockImplementation(async () => redirect('/auth/login'))

    await expect(getRtSubjectData()).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_REDIRECT'),
    })
    expect(mockCapture).not.toHaveBeenCalled()
  })
})

// ---- Exam availability ----------------------------------------------------

describe('getRtSubjectData — exam availability', () => {
  it('reports the exam available when the RT subject has an enabled exam config', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))
    mockGetExamEnabledSubjects.mockResolvedValue([{ id: SUBJECT_ID, code: 'RT' }])

    const result = await getEnrolledData()

    expect(result.exam.available).toBe(true)
  })

  it('reports the derived question count when the exam is available', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))
    mockGetExamEnabledSubjects.mockResolvedValue([{ id: SUBJECT_ID, code: 'RT' }])
    mockGetCount.mockResolvedValue(25)

    const result = await getEnrolledData()

    expect(result.exam.questionCount).toBe(25)
    expect(mockGetCount).toHaveBeenCalledWith(SUBJECT_ID)
  })

  it('reports no question count and skips the count query when the exam is unavailable', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))
    mockGetCount.mockResolvedValue(25)

    const result = await getEnrolledData()

    expect(result.exam).toEqual({ available: false, questionCount: null })
    expect(mockGetCount).not.toHaveBeenCalled()
  })

  it('reports the exam unavailable when only other subjects have an enabled exam config', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))
    mockGetExamEnabledSubjects.mockResolvedValue([{ id: 'other-subject', code: 'MET' }])

    const result = await getEnrolledData()

    expect(result.exam.available).toBe(false)
  })

  it('reports the exam unavailable when the exam-config query failed and returned no subjects', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))
    mockGetExamEnabledSubjects.mockResolvedValue([])

    const result = await getEnrolledData()

    expect(result.exam.available).toBe(false)
  })

  it('reports the exam unavailable and sends the failure to Sentry when the exam-config read rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('Failed to fetch exam configs: x')
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))
    mockGetExamEnabledSubjects.mockRejectedValue(error)

    const result = await getEnrolledData()

    expect(result.exam).toEqual({ available: false, questionCount: null })
    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockCapture).toHaveBeenCalledWith(error)
  })

  it('lets a redirect from the exam-config read through instead of degrading', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))
    mockGetExamEnabledSubjects.mockImplementation(async () => redirect('/auth/login'))

    await expect(getRtSubjectData()).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_REDIRECT'),
    })
    expect(mockCapture).not.toHaveBeenCalled()
  })
})

// ---- Subject-lookup error ------------------------------------------------

describe('getRtSubjectData — subject lookup failure', () => {
  it('throws when the subject query returns an error', async () => {
    mockFrom.mockReturnValue(
      buildChain({ data: null, error: { message: 'relation does not exist' } }),
    )

    await expect(getRtSubjectData()).rejects.toThrow(/Failed to load VFR RT subject/)
  })

  it('returns null when the subject is hidden by RLS (not enrolled)', async () => {
    mockFrom.mockReturnValue(buildChain({ data: null, error: null }))

    await expect(getRtSubjectData()).resolves.toBeNull()
  })

  it('logs the raw DB error server-side before throwing the generic message', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFrom.mockReturnValue(
      buildChain({ data: null, error: { message: 'relation does not exist' } }),
    )

    // Assert the GENERIC message is thrown, not the raw DB error (code-style §5 —
    // never surface error.message to callers).
    await expect(getRtSubjectData()).rejects.toThrow('Failed to load VFR RT subject')

    expect(consoleSpy).toHaveBeenCalledWith(
      '[getRtSubjectData] Subject lookup failed:',
      'relation does not exist',
    )
    consoleSpy.mockRestore()
  })
})

// ---- Parallel reads -------------------------------------------------------

describe('getRtSubjectData — parallel reads', () => {
  it('starts the exam-availability read while the subject lookup is still pending', async () => {
    let release!: (v: unknown) => void
    const lookup = new Promise((resolve) => {
      release = resolve
    })
    mockFrom.mockReturnValue(buildChain(lookup))

    const result = getRtSubjectData()
    await vi.waitFor(() => expect(mockFrom).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 10))
    expect(mockGetExamEnabledSubjects).toHaveBeenCalled()

    release({ data: { id: SUBJECT_ID }, error: null })
    await result
  })
})

describe('getRtSubjectData — soft-delete filter', () => {
  it('looks up only a live RT subject', async () => {
    mockFrom.mockReturnValue(buildChain({ data: { id: SUBJECT_ID }, error: null }))

    await getRtSubjectData()

    expect(hasDeletedAtFilter(chainLog, 'easa_subjects')).toBe(true)
  })
})
