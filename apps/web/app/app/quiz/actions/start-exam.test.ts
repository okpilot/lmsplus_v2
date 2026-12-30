// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const { mockVerifySessionUser, mockRpc } = vi.hoisted(() => ({
  mockVerifySessionUser: vi.fn(),
  mockRpc: vi.fn(),
}))

const mockClient = vi.hoisted(() => ({ rpc: mockRpc }))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => mockClient,
}))

vi.mock('@/lib/auth/verify-session-user', () => ({
  verifySessionUser: mockVerifySessionUser,
}))

// ---- Subject under test ---------------------------------------------------

import { SIGN_IN } from './progress-error-messages'
import { startExamSession } from './start-exam'

// ---- Fixtures -------------------------------------------------------------

const VALID_SUBJECT_ID = '00000000-0000-4000-a000-000000000001'

const VALID_SESSION_ID = '00000000-0000-4000-a000-000000000010'
const VALID_QUESTION_IDS = [
  '00000000-0000-4000-a000-000000000020',
  '00000000-0000-4000-a000-000000000021',
  '00000000-0000-4000-a000-000000000022',
]

const VALID_STARTED_AT = '2026-04-27T12:00:00.000Z'

const RPC_SUCCESS = {
  data: {
    session_id: VALID_SESSION_ID,
    question_ids: VALID_QUESTION_IDS,
    time_limit_seconds: 3600,
    total_questions: 3,
    pass_mark: 75,
    started_at: VALID_STARTED_AT,
  },
  error: null,
}

// ---- Lifecycle ------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

// ---- Auth -----------------------------------------------------------------

describe('startExamSession — authentication', () => {
  it('returns not-authenticated when the session has no verified user', async () => {
    mockVerifySessionUser.mockResolvedValue(null)
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result).toEqual({ success: false, error: 'Not authenticated' })
    expect(mockVerifySessionUser).toHaveBeenCalledWith(mockClient)
  })
})

// ---- Input validation -----------------------------------------------------

describe('startExamSession — input validation', () => {
  it('returns failure when subjectId is missing', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'u1', email: null })
    const result = await startExamSession({})
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error).toBe('Invalid input')
  })

  it('returns failure when subjectId is not a valid UUID', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'u1', email: null })
    const result = await startExamSession({ subjectId: 'not-a-uuid' })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error).toBe('Invalid input')
  })

  it('returns failure for completely invalid input', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'u1', email: null })
    const result = await startExamSession(null)
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error).toBe('Invalid input')
  })
})

// ---- RPC error handling ---------------------------------------------------

describe('startExamSession — RPC error messages', () => {
  beforeEach(() => {
    mockVerifySessionUser.mockResolvedValue({ id: 'u1', email: null })
  })

  it.each([
    ['already in progress', 'A Practice Exam is already in progress for this subject.'],
    [
      'xx no exam configuration found for this subject',
      'Practice Exam is not configured for this subject.',
    ],
    [
      'not enough active questions available',
      'Not enough questions available to start this Practice Exam.',
    ],
  ])('does not map the substring-only message %s', async (message, copy) => {
    mockRpc.mockResolvedValue({ data: null, error: { message } })
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error).not.toBe(copy)
  })

  it('returns a domain-specific error when a Practice Exam is already in progress', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'an exam session is already in progress for this subject' },
    })
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error).toBe('A Practice Exam is already in progress for this subject.')
  })

  it('returns a domain-specific error when no exam configuration exists', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'no exam configuration found for this subject' },
    })
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error).toBe('Practice Exam is not configured for this subject.')
  })

  it('returns a domain-specific error when there are not enough active questions', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: {
        message: 'not enough active questions for topic 1.2 (subtopic none). Need 5, found 2',
      },
    })
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error).toBe('Not enough questions available to start this Practice Exam.')
  })

  it('tells the student to sign in again when the sign-in has ended', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { code: 'sign_in_ended', message: 'not_authenticated' },
    })
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result).toEqual({ success: false, error: SIGN_IN })
  })

  it('tells the user to finish their other session when one is already active', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'another_session_active' } })
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error).toBe(
      'You already have an active session. Finish or discard it before starting a new one.',
    )
  })

  it('flags the start as blocked when another session is already active', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'another_session_active' } })
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result).toMatchObject({ success: false, blocked: true })
  })

  it('does not flag the start as blocked for an unrelated failure', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'unexpected db failure' } })
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result.success).toBe(false)
    expect(result).not.toHaveProperty('blocked', true)
  })

  it('returns a generic failure for an unknown RPC error', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'unexpected db failure' } })
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error).toBe('Failed to start Practice Exam.')
  })

  it('returns a generic failure when RPC returns null data without an error', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error).toBe('Failed to start Practice Exam.')
  })
})

// ---- RPC payload validation ----------------------------------------------

describe('startExamSession — RPC payload validation', () => {
  beforeEach(() => {
    mockVerifySessionUser.mockResolvedValue({ id: 'u1', email: null })
  })

  it('returns a generic failure when the RPC payload is missing session_id', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      mockRpc.mockResolvedValue({
        data: {
          // session_id missing
          question_ids: ['00000000-0000-4000-a000-000000000010'],
          time_limit_seconds: 3600,
          total_questions: 1,
          pass_mark: 75,
          started_at: '2026-04-27T12:00:00.000Z',
          internal_secret: 'should-not-be-logged',
        },
        error: null,
      })

      const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Failed to start Practice Exam.')

      // Logs failed field path for diagnostics — no PII / payload contents leaked
      expect(consoleSpy).toHaveBeenCalledWith('[startExamSession] Invalid RPC payload, fields:', [
        'session_id',
      ])
      // Catch any future change that logs full issues (would expose `input` field with payload values)
      const allLoggedArgs = consoleSpy.mock.calls.flat().map((arg) => JSON.stringify(arg))
      for (const logged of allLoggedArgs) {
        expect(logged).not.toContain('should-not-be-logged')
        expect(logged).not.toContain('00000000-0000-4000-a000-000000000010')
      }
    } finally {
      consoleSpy.mockRestore()
    }
  })

  it('rejects pass_mark = 0 (DB CHECK requires pass_mark > 0)', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      mockRpc.mockResolvedValue({
        data: { ...RPC_SUCCESS.data, pass_mark: 0 },
        error: null,
      })

      const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Failed to start Practice Exam.')
      expect(consoleSpy).toHaveBeenCalledWith('[startExamSession] Invalid RPC payload, fields:', [
        'pass_mark',
      ])
    } finally {
      consoleSpy.mockRestore()
    }
  })
})

// ---- Happy path -----------------------------------------------------------

describe('startExamSession — happy path', () => {
  it('returns exam session data on success', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'u1', email: null })
    mockRpc.mockResolvedValue(RPC_SUCCESS)

    const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.sessionId).toBe(VALID_SESSION_ID)
    expect(result.questionIds).toEqual(VALID_QUESTION_IDS)
    expect(result.totalQuestions).toBe(3)
    expect(result.timeLimitSeconds).toBe(3600)
    expect(result.passMark).toBe(75)
    expect(result.startedAt).toBe(VALID_STARTED_AT)
  })

  it('passes p_subject_id to the start_exam_session RPC', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: 'u1', email: null })
    mockRpc.mockResolvedValue(RPC_SUCCESS)

    await startExamSession({ subjectId: VALID_SUBJECT_ID })

    expect(mockRpc).toHaveBeenCalledWith('start_exam_session', {
      p_subject_id: VALID_SUBJECT_ID,
    })
  })
})

// ---- Uncaught errors ------------------------------------------------------

describe('startExamSession — uncaught errors', () => {
  it('returns a generic error and logs when an unexpected exception is thrown', async () => {
    mockVerifySessionUser.mockRejectedValue(new Error('network failure'))
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await startExamSession({ subjectId: VALID_SUBJECT_ID })
      expect(result.success).toBe(false)
      if (!result.success) expect(result.error).toBe('Something went wrong. Please try again.')
      expect(consoleSpy).toHaveBeenCalledWith(
        '[startExamSession] Uncaught error:',
        expect.any(Error),
      )
    } finally {
      consoleSpy.mockRestore()
    }
  })
})
