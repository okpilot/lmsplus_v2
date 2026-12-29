import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks -----------------------------------------------------------------

const { mockVerifySessionUser, mockFrom } = vi.hoisted(() => ({
  mockVerifySessionUser: vi.fn(),
  mockFrom: vi.fn(),
}))

const mockClient = vi.hoisted(() => ({ from: mockFrom }))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => mockClient,
}))

vi.mock('@/lib/auth/verify-session-user', () => ({
  verifySessionUser: mockVerifySessionUser,
}))

// ---- Subject under test ----------------------------------------------------

import { discardQuiz } from './discard'
import { PROGRESS_ERROR_MESSAGES } from './progress-error-messages'

// ---- Helpers ---------------------------------------------------------------

/** Builds a fluent chain that resolves to the given return value. */
function buildChain(returnValue: unknown) {
  const awaitable = {
    // biome-ignore lint/suspicious/noThenProperty: intentional thenable for Supabase chain mock
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
      Promise.resolve(returnValue).then(resolve, reject),
  }
  return new Proxy(awaitable as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'then') return target.then
      return (..._args: unknown[]) => buildChain(returnValue)
    },
  })
}

// ---- Tests -----------------------------------------------------------------

describe('discardQuiz', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockVerifySessionUser.mockResolvedValue({ id: 'user-1', email: null })
  })

  // ---- auth ----------------------------------------------------------------

  it('returns not-authenticated when the session has no verified user', async () => {
    mockVerifySessionUser.mockResolvedValue(null)
    const result = await discardQuiz({ sessionId: '00000000-0000-4000-a000-000000000001' })
    expect(result).toEqual({ success: false, error: 'Not authenticated' })
    expect(mockVerifySessionUser).toHaveBeenCalledWith(mockClient)
  })

  // ---- input validation ----------------------------------------------------

  it('returns invalid-input error when sessionId is not a UUID', async () => {
    const result = await discardQuiz({ sessionId: 'not-a-uuid' })
    expect(result).toEqual({ success: false, error: 'Invalid input' })
  })

  it('returns invalid-input error when input is missing entirely', async () => {
    const result = await discardQuiz(null)
    expect(result).toEqual({ success: false, error: 'Invalid input' })
  })

  // ---- session soft-delete -------------------------------------------------

  /**
   * Helper: build a quiz_sessions chain that:
   *   - returns `selectResult` when the chain ends with `.maybeSingle()` or `.single()`
   *     (a function gives the result of the next read)
   *   - returns `updateResult` otherwise (UPDATE ... .select('id'))
   */
  function quizSessionsDualChain(selectResult: unknown, updateResult: unknown) {
    function makeChain(returnValue: unknown): unknown {
      const awaitable = {
        // biome-ignore lint/suspicious/noThenProperty: intentional thenable for Supabase chain mock
        then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
          Promise.resolve(returnValue).then(resolve, reject),
      }
      return new Proxy(awaitable as Record<string, unknown>, {
        get(target, prop) {
          if (prop === 'then') return target.then
          if (prop === 'maybeSingle' || prop === 'single') {
            const read = () => (typeof selectResult === 'function' ? selectResult() : selectResult)
            return () => makeChain(read())
          }
          return (..._args: unknown[]) => makeChain(returnValue)
        },
      })
    }
    return makeChain(updateResult)
  }

  it('soft-deletes the session and returns success', async () => {
    mockFrom.mockReturnValue(
      quizSessionsDualChain(
        { data: { id: '00000000-0000-4000-a000-000000000001', mode: 'quick_quiz' }, error: null },
        { data: [{ id: '00000000-0000-4000-a000-000000000001' }], error: null },
      ),
    )

    const result = await discardQuiz({
      sessionId: '00000000-0000-4000-a000-000000000001',
    })

    expect(result).toEqual({ success: true })
    expect(mockFrom).toHaveBeenCalledWith('quiz_sessions')
  })

  it('soft-deletes a mock_exam (Practice Exam) session — regression guard', async () => {
    mockFrom.mockReturnValue(
      quizSessionsDualChain(
        { data: { id: '00000000-0000-4000-a000-000000000001', mode: 'mock_exam' }, error: null },
        { data: [{ id: '00000000-0000-4000-a000-000000000001' }], error: null },
      ),
    )

    const result = await discardQuiz({
      sessionId: '00000000-0000-4000-a000-000000000001',
    })

    expect(result).toEqual({ success: true })
  })

  it('rejects discard for internal_exam sessions (server-side guard)', async () => {
    mockFrom.mockReturnValue(
      quizSessionsDualChain(
        {
          data: { id: '00000000-0000-4000-a000-000000000001', mode: 'internal_exam' },
          error: null,
        },
        // Should never be reached — UPDATE must not run.
        { data: [{ id: '00000000-0000-4000-a000-000000000001' }], error: null },
      ),
    )

    const result = await discardQuiz({
      sessionId: '00000000-0000-4000-a000-000000000001',
    })

    expect(result).toEqual({ success: false, error: 'cannot_discard_internal_exam' })
  })

  it('rejects discarding a vfr_rt_exam session', async () => {
    mockFrom.mockReturnValue(
      quizSessionsDualChain(
        {
          data: { id: '00000000-0000-4000-a000-000000000001', mode: 'vfr_rt_exam' },
          error: null,
        },
        // Should never be reached — UPDATE must not run.
        { data: [{ id: '00000000-0000-4000-a000-000000000001' }], error: null },
      ),
    )

    const result = await discardQuiz({
      sessionId: '00000000-0000-4000-a000-000000000001',
    })

    expect(result).toEqual({ success: false, error: 'cannot_discard_vfr_rt_exam' })
  })

  function mockZeroRowUpdate(usersResult: unknown) {
    mockFrom.mockImplementation((table: string) =>
      table === 'users'
        ? buildChain(usersResult)
        : quizSessionsDualChain(
            {
              data: { id: '00000000-0000-4000-a000-000000000001', mode: 'quick_quiz' },
              error: null,
            },
            { data: [], error: null },
          ),
    )
  }

  const ZERO_ROW_INPUT = { sessionId: '00000000-0000-4000-a000-000000000001' }

  it('returns session-not-found when the update changes no rows and the caller is active', async () => {
    mockZeroRowUpdate({ data: { id: 'user-1' }, error: null })
    const result = await discardQuiz(ZERO_ROW_INPUT)
    expect(result).toEqual({ success: false, error: 'Session not found or already discarded' })
  })

  it('returns the account-inactive message when the update changes no rows and the caller is deactivated', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockZeroRowUpdate({ data: null, error: null })
    const result = await discardQuiz(ZERO_ROW_INPUT)
    expect(result).toEqual({ success: false, error: 'Your account is no longer active.' })
  })

  it('returns a generic discard failure, not the inactive message, when the caller lookup errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockZeroRowUpdate({ data: null, error: { message: 'boom', code: 'XX000' } })
    const result = await discardQuiz(ZERO_ROW_INPUT)
    expect(result).toEqual({ success: false, error: 'Failed to discard quiz' })
  })

  it('returns failure when the session is not found by the pre-fetch', async () => {
    mockFrom.mockReturnValue(
      quizSessionsDualChain({ data: null, error: null }, { data: [], error: null }),
    )
    const result = await discardQuiz(ZERO_ROW_INPUT)
    expect(result).toEqual({ success: false, error: 'Session not found or already discarded' })
  })

  it('returns failure when the session soft-delete query errors', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'quiz_sessions')
        return quizSessionsDualChain(
          {
            data: { id: '00000000-0000-4000-a000-000000000001', mode: 'quick_quiz' },
            error: null,
          },
          { error: { message: 'constraint violation' } },
        )
      return buildChain({ error: null })
    })

    const result = await discardQuiz({
      sessionId: '00000000-0000-4000-a000-000000000001',
    })

    expect(result).toEqual({ success: false, error: 'Failed to discard quiz' })
  })

  it('returns failure when the session pre-fetch query errors', async () => {
    mockFrom.mockReturnValue(
      quizSessionsDualChain(
        { data: null, error: { message: 'connection lost', code: 'XX000' } },
        { data: [{ id: '00000000-0000-4000-a000-000000000001' }], error: null },
      ),
    )

    const result = await discardQuiz({
      sessionId: '00000000-0000-4000-a000-000000000001',
    })

    expect(result).toEqual({ success: false, error: 'Failed to discard quiz' })
  })

  // ---- the quiz on another device --------------------------------------------

  const SESSION_ID = '00000000-0000-4000-a000-000000000001'
  const DEVICE_ID = '00000000-0000-4000-a000-0000000000d1'
  const OTHER_DEVICE_ID = '00000000-0000-4000-a000-0000000000d2'

  const openRow = (activeDeviceId: string | null) => ({
    data: {
      id: SESSION_ID,
      mode: 'quick_quiz',
      active_device_id: activeDeviceId,
      deleted_at: null,
      ended_at: null,
    },
    error: null,
  })

  /** The write changes no row. `secondRead` is what the quiz row shows after that. */
  function mockRefusedWrite(secondRead: unknown) {
    const reads = [openRow(DEVICE_ID), secondRead]
    mockFrom.mockImplementation((table: string) =>
      table === 'users'
        ? buildChain({ data: { id: 'user-1' }, error: null })
        : quizSessionsDualChain(() => reads.shift(), { data: [], error: null }),
    )
  }

  it('says that the quiz was taken over only when another device holds it at the write', async () => {
    const input = { sessionId: SESSION_ID, deviceId: DEVICE_ID }

    mockRefusedWrite(openRow(OTHER_DEVICE_ID))
    expect(await discardQuiz(input)).toEqual({
      success: false,
      error: PROGRESS_ERROR_MESSAGES.session_taken_over,
    })

    const notFound = { success: false, error: 'Session not found or already discarded' }
    mockRefusedWrite(openRow(DEVICE_ID))
    expect(await discardQuiz(input)).toEqual(notFound)
    mockRefusedWrite({ data: null, error: null })
    expect(await discardQuiz(input)).toEqual(notFound)
    mockRefusedWrite(openRow(null))
    expect(await discardQuiz(input)).toEqual(notFound)
    // A call without a device id cannot have lost the quiz to another device.
    mockRefusedWrite(openRow(OTHER_DEVICE_ID))
    expect(await discardQuiz({ sessionId: SESSION_ID })).toEqual(notFound)
  })

  it('logs and returns the general failure when the quiz cannot be read after a refused write', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRefusedWrite({ data: null, error: { message: 'connection lost', code: 'XX000' } })

    const result = await discardQuiz({ sessionId: SESSION_ID, deviceId: DEVICE_ID })

    expect(result).toEqual({ success: false, error: 'Failed to discard quiz' })
    expect(log).toHaveBeenCalled()
  })

  it('refuses a device id that is not a UUID without a database call', async () => {
    const result = await discardQuiz({
      sessionId: '00000000-0000-4000-a000-000000000001',
      deviceId: 'not-a-uuid',
    })

    expect(result).toEqual({ success: false, error: 'Invalid input' })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  // ---- legacy input ----------------------------------------------------------

  it('ignores a draftId field and never touches quiz_drafts', async () => {
    mockFrom.mockReturnValue(
      quizSessionsDualChain(
        { data: { id: '00000000-0000-4000-a000-000000000001', mode: 'quick_quiz' }, error: null },
        { data: [{ id: '00000000-0000-4000-a000-000000000001' }], error: null },
      ),
    )

    const result = await discardQuiz({
      sessionId: '00000000-0000-4000-a000-000000000001',
      draftId: '00000000-0000-4000-a000-000000000002',
    })

    expect(result).toEqual({ success: true })
    const tablesCalled = mockFrom.mock.calls.map((c: unknown[]) => c[0])
    expect(tablesCalled).not.toContain('quiz_drafts')
  })

  // ---- unexpected errors ---------------------------------------------------

  it('returns a generic error when an unexpected exception is thrown', async () => {
    mockVerifySessionUser.mockRejectedValue(new Error('network failure'))

    const result = await discardQuiz({
      sessionId: '00000000-0000-4000-a000-000000000001',
    })

    expect(result).toEqual({
      success: false,
      error: 'Something went wrong. Please try again.',
    })
  })
})
