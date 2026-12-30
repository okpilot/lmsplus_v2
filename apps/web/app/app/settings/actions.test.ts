import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const { mockVerifySessionUser, mockGetCallerProfile, mockFrom, mockRevalidatePath, mockClient } =
  vi.hoisted(() => {
    const mockFrom = vi.fn()
    return {
      mockVerifySessionUser: vi.fn(),
      mockGetCallerProfile: vi.fn(),
      mockFrom,
      mockRevalidatePath: vi.fn(),
      mockClient: { from: mockFrom },
    }
  })

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => mockClient,
}))

vi.mock('@/lib/auth/verify-session-user', () => ({
  verifySessionUser: mockVerifySessionUser,
}))

vi.mock('@/lib/auth/get-caller-profile', () => ({ getCallerProfile: mockGetCallerProfile }))

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))

// ---- Subject under test ---------------------------------------------------

import { updateOwnIdentity } from './actions'

// ---- Helpers ---------------------------------------------------------------

const USER_ID = 'aaaaaaaa-0000-4000-a000-000000000001'

function mockAuthenticatedUser(role = 'instructor') {
  mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: 'test@example.com' })
  mockGetCallerProfile.mockResolvedValue({ data: { role }, error: null })
}

const SIGN_IN = 'Your sign-in has expired. Please sign in again.'
const NOT_SAVED = 'Your changes were not saved. Check them and try again.'
const SAVE_FAULT = 'Your changes were not saved. Your text is still here. Try again.'
const DATE = '1990-05-04'

function buildUpdateChain({
  error = null,
  data = [{ id: USER_ID }],
}: {
  error?: { message: string } | null
  data?: { id: string }[]
} = {}) {
  const update = vi.fn().mockReturnValue({
    eq: vi.fn().mockReturnValue({
      select: vi.fn().mockResolvedValue({ data: error ? null : data, error }),
    }),
  })
  mockFrom.mockReturnValue({ update })
  return update
}

// ---- Tests ----------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('updateOwnIdentity', () => {
  describe('input validation (runs before auth)', () => {
    afterEach(() => {
      expect(mockVerifySessionUser).not.toHaveBeenCalled()
    })

    it('says that nothing was saved when neither a name nor a date is sent', async () => {
      const result = await updateOwnIdentity({})

      expect(result).toEqual({ success: false, error: NOT_SAVED })
      expect(mockFrom).not.toHaveBeenCalled()
    })

    it('returns failure when fullName is empty', async () => {
      const result = await updateOwnIdentity({ fullName: '' })

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Name is required')
    })

    it('returns failure when fullName is whitespace only', async () => {
      const result = await updateOwnIdentity({ fullName: '   ' })

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Name is required')
    })

    it('returns failure when fullName exceeds 200 characters', async () => {
      const longName = 'A'.repeat(201)

      const result = await updateOwnIdentity({ fullName: longName })

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Name is too long')
    })

    it('returns failure when raw input is not an object', async () => {
      const result = await updateOwnIdentity('Alice')

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBeTruthy()
    })
  })

  describe('auth guard', () => {
    it('asks for a new sign-in when the session has no verified user', async () => {
      mockVerifySessionUser.mockResolvedValue(null)

      const result = await updateOwnIdentity({ fullName: 'Alice' })
      expect(result).toEqual({ success: false, error: SIGN_IN })
      expect(mockVerifySessionUser).toHaveBeenCalledWith(mockClient)
    })
  })

  describe('happy path', () => {
    it('updates full_name on the users table and revalidates /app', async () => {
      mockAuthenticatedUser()
      buildUpdateChain()

      const result = await updateOwnIdentity({ fullName: 'Alice Pilot' })

      expect(result.success).toBe(true)
      expect(mockFrom).toHaveBeenCalledWith('users')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app')
    })

    it('trims leading and trailing whitespace from fullName before saving', async () => {
      mockAuthenticatedUser()
      // Capture the update call argument to verify trimmed value is written
      let updatedPayload: Record<string, unknown> | undefined
      mockFrom.mockReturnValue({
        update: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
          updatedPayload = payload
          return {
            eq: vi.fn().mockReturnValue({
              select: vi.fn().mockResolvedValue({ data: [{ id: USER_ID }], error: null }),
            }),
          }
        }),
      })

      const result = await updateOwnIdentity({ fullName: '  Alice Pilot  ' })

      expect(result.success).toBe(true)
      expect(updatedPayload?.full_name).toBe('Alice Pilot')
    })

    it('accepts a name that is exactly 200 characters', async () => {
      mockAuthenticatedUser()
      buildUpdateChain()
      const exactName = 'B'.repeat(200)

      const result = await updateOwnIdentity({ fullName: exactName })

      expect(result.success).toBe(true)
    })
  })

  describe('date of birth', () => {
    it('writes name and date for a student', async () => {
      vi.useFakeTimers({ now: new Date('2026-12-23T09:05:00Z'), toFake: ['Date'] })
      mockAuthenticatedUser('student')
      const update = buildUpdateChain()

      const result = await updateOwnIdentity({ fullName: 'Alice', dateOfBirth: DATE })

      expect(result).toEqual({ success: true, savedAt: Date.parse('2026-12-23T09:05:00Z') })
      expect(update).toHaveBeenCalledWith({ full_name: 'Alice', date_of_birth: DATE })
    })

    it('writes only the name for a student who sends no date', async () => {
      mockAuthenticatedUser('student')
      const update = buildUpdateChain()

      const result = await updateOwnIdentity({ fullName: 'Alice' })

      expect(result).toEqual({ success: true, savedAt: expect.any(Number) })
      expect(update).toHaveBeenCalledWith({ full_name: 'Alice' })
    })

    it.each(['1899-12-31', '2999-01-01', 'yesterday'])('refuses the date %s', async (date) => {
      const result = await updateOwnIdentity({ fullName: 'Alice', dateOfBirth: date })

      expect(result).toEqual({
        success: false,
        error: 'Enter a date from 1 January 1900 to today.',
      })
      expect(mockVerifySessionUser).not.toHaveBeenCalled()
    })

    it('does not name the date column for staff, also when a date is sent', async () => {
      mockAuthenticatedUser('admin')
      const update = buildUpdateChain()

      const result = await updateOwnIdentity({ fullName: 'Alice', dateOfBirth: DATE })

      expect(result).toEqual({ success: true, savedAt: expect.any(Number) })
      expect(update).toHaveBeenCalledWith({ full_name: 'Alice' })
    })

    it('saves nothing for staff who send only a date', async () => {
      mockAuthenticatedUser('admin')
      const update = buildUpdateChain()
      expect(await updateOwnIdentity({ fullName: 'Alice' })).toEqual({
        success: true,
        savedAt: expect.any(Number),
      })
      update.mockClear()

      const result = await updateOwnIdentity({ dateOfBirth: DATE })

      expect(result).toEqual({ success: false, error: NOT_SAVED })
      expect(update).not.toHaveBeenCalled()
    })

    it('says to wait during a supervised exam', async () => {
      mockAuthenticatedUser('student')
      buildUpdateChain({ error: { message: 'live_exam_in_progress' } })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateOwnIdentity({ fullName: 'Alice', dateOfBirth: DATE })

      expect(result).toEqual({ success: false, error: 'You can change this after your exam.' })
    })

    it('writes nothing when the own profile cannot be read', async () => {
      mockAuthenticatedUser()
      mockGetCallerProfile.mockResolvedValue({ data: null, error: { message: 'boom' } })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateOwnIdentity({ fullName: 'Alice' })

      expect(result).toEqual({ success: false, error: SAVE_FAULT })
      expect(mockFrom).not.toHaveBeenCalled()
    })

    it('reports a fault and writes nothing when the own profile is not live', async () => {
      mockAuthenticatedUser()
      mockGetCallerProfile.mockResolvedValue({ data: null, error: null })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateOwnIdentity({ fullName: 'Alice' })

      expect(result).toEqual({ success: false, error: SAVE_FAULT })
      expect(mockFrom).not.toHaveBeenCalled()
    })
  })

  describe('zero-row check', () => {
    it('reports a fault when no row was updated', async () => {
      mockAuthenticatedUser()
      buildUpdateChain({ data: [] })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateOwnIdentity({ fullName: 'Alice' })

      expect(result).toEqual({ success: false, error: SAVE_FAULT })
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })
  })

  describe('ended sign-in', () => {
    const ENDED = { message: 'not_authenticated', code: 'sign_in_ended' }

    it('asks for a new sign-in when the profile read is refused', async () => {
      mockAuthenticatedUser()
      mockGetCallerProfile.mockResolvedValue({ data: null, error: ENDED })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateOwnIdentity({ fullName: 'Alice' })

      expect(result).toEqual({ success: false, error: SIGN_IN })
      expect(mockFrom).not.toHaveBeenCalled()
    })

    it('asks for a new sign-in when the write is refused', async () => {
      mockAuthenticatedUser()
      buildUpdateChain({ error: ENDED })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateOwnIdentity({ fullName: 'Alice' })

      expect(result).toEqual({ success: false, error: SIGN_IN })
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })
  })

  describe('database error', () => {
    it('reports a fault for an unknown database error', async () => {
      mockAuthenticatedUser()
      buildUpdateChain({ error: { message: 'connection timeout' } })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateOwnIdentity({ fullName: 'Alice' })

      expect(result).toEqual({ success: false, error: SAVE_FAULT })
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })

    it('says to check the changes when the database refuses the input', async () => {
      mockAuthenticatedUser()
      buildUpdateChain({ error: { message: 'invalid_input' } })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateOwnIdentity({ fullName: 'Alice' })

      expect(result).toEqual({ success: false, error: NOT_SAVED })
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })
  })
})
