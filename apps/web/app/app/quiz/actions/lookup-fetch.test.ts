import { redirect } from 'next/navigation'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const { mockGetTopicsWithSubtopics, mockRequireAuthUser, mockCapture } = vi.hoisted(() => ({
  mockCapture: vi.fn(),
  mockGetTopicsWithSubtopics: vi.fn(),
  mockRequireAuthUser: vi.fn(),
}))

vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }))

vi.mock('@/lib/auth/require-auth-user', () => ({
  requireAuthUser: mockRequireAuthUser,
}))

vi.mock('@/lib/queries/quiz-subject-queries', () => ({
  getTopicsWithSubtopics: (...args: unknown[]) => mockGetTopicsWithSubtopics(...args),
}))

// ---- Subject under test ---------------------------------------------------

import { fetchTopicsWithSubtopics } from './lookup'

// ---- Fixtures -------------------------------------------------------------

const USER_ID = '00000000-0000-4000-a000-000000000001'
const SUBJECT_ID = '00000000-0000-4000-a000-000000000010'
const TOPIC_ID = '00000000-0000-4000-a000-000000000020'
const SUBTOPIC_ID = '00000000-0000-4000-a000-000000000030'

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireAuthUser.mockResolvedValue({ id: USER_ID })
})

// ---- fetchTopicsWithSubtopics ---------------------------------------------

const TOPIC_WITH_SUBTOPICS = [
  {
    id: TOPIC_ID,
    code: 'AERO',
    name: 'Aerodynamics',
    questionCount: 5,
    subtopics: [{ id: SUBTOPIC_ID, code: 'LIFT', name: 'Lift', questionCount: 3 }],
  },
]

describe('fetchTopicsWithSubtopics', () => {
  it('returns the topics-with-subtopics tree for the given subjectId', async () => {
    mockGetTopicsWithSubtopics.mockResolvedValue(TOPIC_WITH_SUBTOPICS)
    const result = await fetchTopicsWithSubtopics(SUBJECT_ID)
    expect(mockGetTopicsWithSubtopics).toHaveBeenCalledWith(SUBJECT_ID)
    expect(result).toEqual(TOPIC_WITH_SUBTOPICS)
  })

  it('returns an empty array when no topics exist for the subject', async () => {
    mockGetTopicsWithSubtopics.mockResolvedValue([])
    const result = await fetchTopicsWithSubtopics(SUBJECT_ID)
    expect(result).toEqual([])
  })

  it('returns empty array and logs when the id is not a valid UUID', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await fetchTopicsWithSubtopics('not-a-uuid')
    expect(result).toEqual([])
    expect(consoleSpy).toHaveBeenCalledWith('[fetchTopicsWithSubtopics] Invalid input')
    consoleSpy.mockRestore()
  })

  it('returns empty array and logs when the id is null', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await fetchTopicsWithSubtopics(null)
    expect(result).toEqual([])
    expect(consoleSpy).toHaveBeenCalledWith('[fetchTopicsWithSubtopics] Invalid input')
    consoleSpy.mockRestore()
  })

  it('returns null and reports to Sentry when the underlying helper throws', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('subtopics query failed')
    mockGetTopicsWithSubtopics.mockRejectedValue(error)
    const result = await fetchTopicsWithSubtopics(SUBJECT_ID)
    expect(result).toBeNull()
    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockCapture).toHaveBeenCalledWith(error)
    expect(consoleSpy).toHaveBeenCalled()
    consoleSpy.mockRestore()
  })

  it('lets a redirect from the helper through instead of returning null', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockGetTopicsWithSubtopics.mockImplementation(async () => redirect('/auth/login'))
    await expect(fetchTopicsWithSubtopics(SUBJECT_ID)).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_REDIRECT'),
    })
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it('redirects to login when unauthenticated', async () => {
    mockRequireAuthUser.mockRejectedValue(new Error('NEXT_REDIRECT:/auth/login'))
    await expect(fetchTopicsWithSubtopics(SUBJECT_ID)).rejects.toThrow('NEXT_REDIRECT')
  })
})
