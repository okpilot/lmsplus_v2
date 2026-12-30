import { beforeEach, describe, expect, it, vi } from 'vitest'

const SESSION_ID = '00000000-0000-4000-a000-0000000000a1'
const { mockVerifySessionUser, mockRpc, mockRedirect } = vi.hoisted(() => ({
  mockVerifySessionUser: vi.fn(),
  mockRpc: vi.fn(),
  mockRedirect: vi.fn(),
}))
const client = { rpc: mockRpc }

vi.mock('@repo/db/server', () => ({ createServerSupabaseClient: async () => client }))
vi.mock('@/lib/auth/verify-session-user', () => ({ verifySessionUser: mockVerifySessionUser }))
vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
  unstable_rethrow: (e: unknown) => {
    if (e instanceof Error && e.message.startsWith('NEXT_REDIRECT')) throw e
  },
}))

import { SIGN_IN } from '@/app/app/quiz/actions/progress-error-messages'
import { settleOverdueInternalExam } from './settle-overdue-internal-exam'

const form = (id: string) => {
  const fd = new FormData()
  fd.set('sessionId', id)
  return fd
}
// Passed in both positions so a form action with or without a previous-state argument reads it.
const run = (id: string) => {
  const fd = form(id)
  return (settleOverdueInternalExam as (a: unknown, b: unknown) => Promise<unknown>)(fd, fd)
}

describe('settleOverdueInternalExam', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockVerifySessionUser.mockResolvedValue({ id: 'u1', email: null })
    mockRpc.mockResolvedValue({ data: {}, error: null })
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('settles the attempt and opens its report', async () => {
    await expect(run(SESSION_ID)).rejects.toThrow(
      `NEXT_REDIRECT:/app/internal-exam/report?session=${SESSION_ID}`,
    )
    expect(mockRpc).toHaveBeenCalledWith('complete_overdue_exam_session', {
      p_session_id: SESSION_ID,
    })
  })

  it('rejects a session id that is not a uuid without calling the database', async () => {
    const result = await run('not-a-uuid').catch((e: unknown) => e)

    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockRedirect).not.toHaveBeenCalled()
    expect(result).not.toBeInstanceOf(Error)
  })

  it('tells the student to sign in again when nobody is signed in', async () => {
    mockVerifySessionUser.mockResolvedValue(null)

    const result = await run(SESSION_ID)

    expect(result).toEqual({ success: false, error: SIGN_IN })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  // `not_authenticated` is the answer of the request check for an ended sign-in.
  it.each(['not authenticated', 'not_authenticated'])(
    'tells the student to sign in again when the database refuses with "%s"',
    async (message) => {
      mockRpc.mockResolvedValue({ data: null, error: { message } })

      const result = await run(SESSION_ID)

      expect(result).toEqual({ success: false, error: SIGN_IN })
      expect(mockRedirect).not.toHaveBeenCalled()
    },
  )

  it.each(['session is not an exam', 'session has no deadline to enforce'])(
    'returns a failure without a redirect when the database says "%s"',
    async (message) => {
      mockRpc.mockResolvedValue({ data: null, error: { message } })

      const result = await run(SESSION_ID)

      expect(mockRedirect).not.toHaveBeenCalled()
      expect(result).toEqual({
        success: false,
        error: 'Your exam cannot be closed here. Contact your invigilator.',
      })
      expect(JSON.stringify(result)).not.toContain(message)
    },
  )

  it.each([
    ['an unknown database error', SESSION_ID, { message: 'connection reset' }],
    ['a session id that is not a uuid', 'not-a-uuid', null],
  ])(
    'asks the student to try again and then contact the invigilator for %s',
    async (_name, id, error) => {
      mockRpc.mockResolvedValue({ data: null, error })

      const result = await run(id)

      expect(result).toEqual({
        success: false,
        error:
          'Could not show your result. Try again. If this does not work, contact your invigilator.',
      })
    },
  )

  it('tells the student to wait when the database says the time is not over yet', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'session is not overdue' } })

    const result = await run(SESSION_ID)

    expect(result).toEqual({
      success: false,
      error: 'Your time is not over yet. Try again in a few seconds.',
    })
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  it('tells the student the account is inactive when the user is not found or inactive', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'user not found or inactive' } })

    const result = await run(SESSION_ID)

    expect(result).toEqual({
      success: false,
      error: 'Your account is no longer active. Please contact your administrator.',
    })
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  it('sends the student back to the block page when the session is not found or not accessible', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'session not found or not accessible' },
    })

    await expect(run(SESSION_ID)).rejects.toThrow('NEXT_REDIRECT:/app/exam-running')
    expect(mockRedirect).toHaveBeenCalledWith('/app/exam-running')
  })

  it('does not treat a message that merely contains a known error text as that error', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'wrapped: session is not overdue (details)' },
    })

    const result = await run(SESSION_ID).catch((e: unknown) => e)

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(result).toEqual(expect.objectContaining({ success: false }))
    expect(JSON.stringify(result)).not.toContain('not over yet')
  })

  it.each([
    ['the database call throws', () => mockRpc.mockRejectedValue(new Error('socket closed'))],
    [
      'the sign-in check throws',
      () => mockVerifySessionUser.mockRejectedValue(new Error('socket closed')),
    ],
  ])('asks the student to try again and logs when %s', async (_name, arrange) => {
    arrange()

    const result = await run(SESSION_ID)

    expect(result).toEqual({
      success: false,
      error:
        'Could not show your result. Try again. If this does not work, contact your invigilator.',
    })
    expect(console.error).toHaveBeenCalled()
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  it('returns an error result and logs on any other database error, without a redirect', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } })

    const result = await run(SESSION_ID)

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(result).toEqual(expect.objectContaining({ success: false }))
    expect(console.error).toHaveBeenCalled()
    expect(JSON.stringify(result)).not.toContain('connection reset')
  })
})
