import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireAdmin = vi.hoisted(() => vi.fn())
const mockFrom = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@repo/db/admin', () => ({
  adminClient: { from: mockFrom },
}))

// ---- Subject under test ---------------------------------------------------

import { updateStudent } from './update-student'

// ---- Helpers ---------------------------------------------------------------

const VALID_UUID = '00000000-0000-4000-a000-000000000001'

const VALID_INPUT = {
  id: VALID_UUID,
  full_name: 'Jane Smith',
  role: 'student' as const,
}

function mockAdmin() {
  mockRequireAdmin.mockResolvedValue({
    supabase: { rpc: mockRpc },
    userId: 'admin-1',
    organizationId: 'org-1',
  })
}

function buildUpdateChain({
  error = null,
  data = [{ id: VALID_UUID }],
}: {
  error?: { message: string } | null
  data?: { id: string }[]
} = {}) {
  mockFrom.mockReturnValue({
    update: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          is: vi.fn().mockReturnValue({
            select: vi.fn().mockResolvedValue({ data: error ? null : data, error }),
          }),
        }),
      }),
    }),
  })
}

function mockRpcs({ identity = null, courses = null }: Record<string, string | null> = {}) {
  mockRpc.mockImplementation(async (name: string) => {
    const message = name === 'set_user_identity' ? identity : courses
    return { error: message ? { message } : null }
  })
}

const callsOf = (name: string) => mockRpc.mock.calls.filter((call) => call[0] === name)

const ROLE_NOT_SAVED = 'The role was not saved. Save again.'

// ---- Tests ----------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

describe('updateStudent', () => {
  describe('input validation', () => {
    it('returns failure when input is missing required fields', async () => {
      const result = await updateStudent({})
      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Invalid input')
    })

    it('returns failure when id is not a valid UUID', async () => {
      const result = await updateStudent({ ...VALID_INPUT, id: 'not-a-uuid' })
      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Invalid input')
    })

    it('returns failure when full_name is empty after trimming', async () => {
      const result = await updateStudent({ ...VALID_INPUT, full_name: '   ' })
      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Invalid input')
    })

    it('returns failure when role is not a valid enum value', async () => {
      const result = await updateStudent({ ...VALID_INPUT, role: 'superadmin' })
      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Invalid input')
    })
  })

  describe('happy path', () => {
    it('updates the student profile and revalidates on success', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs()

      const result = await updateStudent(VALID_INPUT)

      expect(result.success).toBe(true)
      expect(mockFrom).toHaveBeenCalledWith('users')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/students')
    })
  })

  describe('course enrolments', () => {
    const COURSE_ID = 'c0a5e000-0000-4000-8000-000000000002'

    it('calls set_user_enrolments for a student when course_ids is provided', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs()

      const result = await updateStudent({ ...VALID_INPUT, course_ids: [COURSE_ID] })

      expect(mockRpc).toHaveBeenCalledWith('set_user_enrolments', {
        p_user_id: VALID_UUID,
        p_course_ids: [COURSE_ID],
      })
      expect(result.success).toBe(true)
    })

    it('calls set_user_enrolments with an empty array to clear all courses', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs()

      await updateStudent({ ...VALID_INPUT, course_ids: [] })

      expect(mockRpc).toHaveBeenCalledWith('set_user_enrolments', {
        p_user_id: VALID_UUID,
        p_course_ids: [],
      })
    })

    it('AC-K3: sweeps without p_course_ids for a student when course_ids is omitted', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs()

      const result = await updateStudent(VALID_INPUT)

      expect(callsOf('set_user_enrolments')).toHaveLength(1)
      expect(mockRpc).toHaveBeenCalledWith('set_user_enrolments', {
        p_user_id: VALID_UUID,
      })
      expect(result.success).toBe(true)
    })

    it.each(['instructor', 'admin'] as const)(
      'AC-K3: does not call the RPC for role %s when course_ids is omitted',
      async (role) => {
        mockAdmin()
        buildUpdateChain()
        mockRpcs()

        const result = await updateStudent({ ...VALID_INPUT, role })

        expect(result.success).toBe(true)
        expect(callsOf('set_user_enrolments')).toEqual([])
      },
    )

    it('AC-K4: calls the RPC once with the given course_ids', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs()

      await updateStudent({ ...VALID_INPUT, course_ids: [COURSE_ID] })

      expect(callsOf('set_user_enrolments')).toHaveLength(1)
      expect(mockRpc).toHaveBeenCalledWith('set_user_enrolments', {
        p_user_id: VALID_UUID,
        p_course_ids: [COURSE_ID],
      })
    })

    it('AC-K5: reports a failed sweep as courses not saved', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs({ courses: 'boom' })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateStudent(VALID_INPUT)

      expect(result).toEqual({
        success: false,
        error: 'Student updated, but courses were not saved: Failed to save courses',
      })
    })

    it('calls set_user_enrolments for an instructor when course_ids is provided', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs()

      await updateStudent({ ...VALID_INPUT, role: 'instructor', course_ids: [COURSE_ID] })

      expect(mockRpc).toHaveBeenCalledWith('set_user_enrolments', {
        p_user_id: VALID_UUID,
        p_course_ids: [COURSE_ID],
      })
    })

    it('returns the mapped reason when the RPC rejects an unknown course', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs({ courses: 'course_not_found' })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateStudent({ ...VALID_INPUT, course_ids: [COURSE_ID] })

      expect(result).toEqual({
        success: false,
        error: 'Student updated, but courses were not saved: Unknown course',
      })
    })

    it('returns a generic reason and hides the raw message for an unmapped RPC error', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs({ courses: 'boom' })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateStudent({ ...VALID_INPUT, course_ids: [COURSE_ID] })

      expect(result).toEqual({
        success: false,
        error: 'Student updated, but courses were not saved: Failed to save courses',
      })
    })
  })

  describe('name and date of birth', () => {
    it('writes both with the client of the admin and only the role with the service role', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs()

      await updateStudent({ ...VALID_INPUT, date_of_birth: '1990-05-04' })

      expect(callsOf('set_user_identity')).toEqual([
        [
          'set_user_identity',
          { p_user_id: VALID_UUID, p_full_name: 'Jane Smith', p_date_of_birth: '1990-05-04' },
        ],
      ])
      expect(mockFrom.mock.results[0]?.value.update).toHaveBeenCalledWith({ role: 'student' })
    })

    it('saves the role and the courses of an edit without a name, and sends no name', async () => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs()
      const courseIds = ['c0a5e000-0000-4000-8000-000000000002']

      const result = await updateStudent({ id: VALID_UUID, role: 'student', course_ids: courseIds })

      expect(result).toEqual({ success: true })
      expect(callsOf('set_user_identity')).toHaveLength(1)
      expect(callsOf('set_user_identity')[0]?.[1].p_user_id).toBe(VALID_UUID)
      expect(callsOf('set_user_identity')[0]?.[1].p_full_name).toBeUndefined()
      expect(mockFrom.mock.results[0]?.value.update).toHaveBeenCalledWith({ role: 'student' })
      expect(mockRpc).toHaveBeenCalledWith('set_user_enrolments', {
        p_user_id: VALID_UUID,
        p_course_ids: courseIds,
      })
    })

    it('refuses a date for a role other than student', async () => {
      const result = await updateStudent({
        ...VALID_INPUT,
        role: 'instructor',
        date_of_birth: '1990-05-04',
      })

      expect(result).toEqual({ success: false, error: 'Invalid input' })
      expect(mockRequireAdmin).not.toHaveBeenCalled()
    })

    it.each([
      ['user_not_found', 'Student not found'],
      [
        'invalid_input',
        'The name or the date of birth was not accepted. Check both and save again.',
      ],
      ['not_authenticated', 'Not authenticated'],
      ['not_admin', 'Admin permission required'],
      ['admin_not_found', 'Admin permission required'],
      ['live_exam_in_progress', 'You can change this after your exam.'],
      ['connection timeout', 'Failed to update student'],
    ])('stops before the role when the database answers %s', async (identity, error) => {
      mockAdmin()
      buildUpdateChain()
      mockRpcs({ identity })
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateStudent(VALID_INPUT)

      expect(result).toEqual({ success: false, error })
      expect(mockFrom).not.toHaveBeenCalled()
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })
  })

  describe('partial failure', () => {
    it.each([
      ['fails', { error: { message: 'connection timeout' } }],
      ['finds no row', { data: [] }],
    ])('says what was saved when the role write %s', async (_what, chain) => {
      mockAdmin()
      buildUpdateChain(chain)
      mockRpcs()
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await updateStudent(VALID_INPUT)

      expect(result).toEqual({ success: false, error: ROLE_NOT_SAVED })
      expect(callsOf('set_user_enrolments')).toEqual([])
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/students')
    })
  })

  describe('auth guard', () => {
    it('propagates the error when requireAdmin throws', async () => {
      mockRequireAdmin.mockRejectedValue(new Error('Forbidden: admin role required'))

      await expect(updateStudent(VALID_INPUT)).rejects.toThrow('Forbidden: admin role required')
    })
  })
})
