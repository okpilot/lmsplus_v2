import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireAdmin = vi.hoisted(() => vi.fn())
const mockFrom = vi.hoisted(() => vi.fn())
const mockCreateUser = vi.hoisted(() => vi.fn())
const mockDeleteUser = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@repo/db/admin', () => ({
  adminClient: {
    from: mockFrom,
    auth: { admin: { createUser: mockCreateUser, deleteUser: mockDeleteUser } },
  },
}))

// ---- Subject under test ---------------------------------------------------

import { createStudent } from './create-student'

// ---- Helpers ---------------------------------------------------------------

const ADMIN_ID = '00000000-0000-4000-a000-000000000001'
const ORG_ID = '00000000-0000-4000-a000-000000000002'
const NEW_USER_ID = '00000000-0000-4000-a000-000000000003'

const VALID_INPUT = {
  email: 'student@example.com',
  full_name: 'Jane Smith',
  role: 'student' as const,
  date_of_birth: '1990-05-04',
}

function mockAdmin() {
  mockRpc.mockResolvedValue({ error: null })
  mockRequireAdmin.mockResolvedValue({
    supabase: { rpc: mockRpc },
    userId: ADMIN_ID,
    organizationId: ORG_ID,
  })
}

function buildChain({ insertError = null }: { insertError?: { message: string } | null } = {}) {
  const mockUpsert = vi.fn().mockResolvedValue({ error: insertError })
  mockFrom.mockReturnValue({ upsert: mockUpsert })
  return mockUpsert
}

function mockAuthCreateUser({
  error = null,
}: {
  error?: { message: string; code?: string } | null
} = {}) {
  mockCreateUser.mockResolvedValue({
    data: error ? null : { user: { id: NEW_USER_ID } },
    error,
  })
}

// ---- Tests ----------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

describe('createStudent', () => {
  describe('input validation', () => {
    it('returns failure when input is missing required fields', async () => {
      const result = await createStudent({})
      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Invalid input')
    })

    it('returns failure when email is invalid', async () => {
      const result = await createStudent({ ...VALID_INPUT, email: 'not-an-email' })
      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Invalid input')
    })

    it('returns failure when role is not a valid enum value', async () => {
      const result = await createStudent({ ...VALID_INPUT, role: 'superadmin' })
      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Invalid input')
    })

    it.each([
      ['a student has no date of birth', { date_of_birth: undefined }],
      ['an instructor has a date of birth', { role: 'instructor' }],
    ])('returns failure when %s', async (_when, over) => {
      expect(await createStudent({ ...VALID_INPUT, ...over })).toEqual({
        success: false,
        error: 'Invalid input',
      })
      expect(mockCreateUser).not.toHaveBeenCalled()
    })

    it('returns failure when full_name is empty', async () => {
      const result = await createStudent({ ...VALID_INPUT, full_name: '   ' })
      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Invalid input')
    })
  })

  describe('happy path', () => {
    it('creates the student, returns its id, and revalidates on success', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser()

      const result = await createStudent(VALID_INPUT)

      expect(result).toEqual({ success: true, id: NEW_USER_ID })
      expect(mockFrom).toHaveBeenCalledWith('users')
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/students')
    })

    it('creates the auth user with no password and no metadata', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser()

      await createStudent(VALID_INPUT)

      expect(mockCreateUser).toHaveBeenCalledWith({
        email: VALID_INPUT.email,
        email_confirm: true,
      })
    })

    it('inserts the profile row with no temp-password expiry armed', async () => {
      mockAdmin()
      const mockUpsert = buildChain()
      mockAuthCreateUser()

      await createStudent(VALID_INPUT)

      expect(mockUpsert).toHaveBeenCalledTimes(1)
      const insertedRow = mockUpsert.mock.calls[0]?.[0]
      expect(insertedRow).not.toHaveProperty('temp_password_expires_at')
      expect(insertedRow).toEqual({
        id: NEW_USER_ID,
        email: VALID_INPUT.email,
        full_name: VALID_INPUT.full_name,
        role: VALID_INPUT.role,
        organization_id: ORG_ID,
        date_of_birth: VALID_INPUT.date_of_birth,
      })
    })

    it('records a user.created audit event for the new student', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser()

      await createStudent(VALID_INPUT)

      expect(mockRpc).toHaveBeenCalledWith('record_auth_event', {
        p_event_type: 'user.created',
        p_resource_id: NEW_USER_ID,
      })
    })

    it('still succeeds when the audit event write fails (best-effort)', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser()
      mockRpc.mockResolvedValue({ error: { message: 'audit insert failed' } })
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await createStudent(VALID_INPUT)

      expect(result.success).toBe(true)
      expect(consoleSpy).toHaveBeenCalledWith(
        '[createStudent] Audit event failed:',
        'audit insert failed',
      )
      consoleSpy.mockRestore()
    })
  })

  describe('auth user creation', () => {
    it('returns a duplicate-email message when the email is already registered', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser({
        error: {
          message: 'A user with this email address has already been registered',
          code: 'email_exists',
        },
      })

      const result = await createStudent(VALID_INPUT)

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('A user with this email already exists')
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })

    it('returns a generic failure when auth user creation fails for other reasons', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser({ error: { message: 'service unavailable' } })

      const result = await createStudent(VALID_INPUT)

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Failed to create student')
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })

    it('returns a generic failure for a registration-worded Auth error that is not a duplicate email', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser({ error: { message: 'Email already registered elsewhere' } })

      const result = await createStudent(VALID_INPUT)

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Failed to create student')
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })
  })

  describe('profile insert', () => {
    it('deletes the auth user and returns failure when profile insert fails', async () => {
      mockAdmin()
      buildChain({ insertError: { message: 'unique constraint' } })
      mockAuthCreateUser()
      mockDeleteUser.mockResolvedValue({ error: null })

      const result = await createStudent(VALID_INPUT)

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Failed to create student')
      expect(mockDeleteUser).toHaveBeenCalledWith(NEW_USER_ID)
      expect(mockRevalidatePath).not.toHaveBeenCalled()
      // No audit event for a failed creation (the audit call is after the success path).
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('logs the orphaned auth user when the rollback delete also fails', async () => {
      mockAdmin()
      buildChain({ insertError: { message: 'unique constraint' } })
      mockAuthCreateUser()
      mockDeleteUser.mockResolvedValue({ error: { message: 'delete failed' } })
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await createStudent(VALID_INPUT)

      expect(result.success).toBe(false)
      expect(errSpy).toHaveBeenCalledWith(
        '[createStudent] Rollback failed — orphaned auth user:',
        NEW_USER_ID,
        'delete failed',
      )
    })
  })

  describe('course enrolments', () => {
    const COURSE_ID = 'c0a5e000-0000-4000-8000-000000000002'

    it('calls set_user_enrolments with the new student and chosen courses for a student', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser()

      const result = await createStudent({ ...VALID_INPUT, course_ids: [COURSE_ID] })

      expect(mockRpc).toHaveBeenCalledWith('set_user_enrolments', {
        p_user_id: NEW_USER_ID,
        p_course_ids: [COURSE_ID],
      })
      expect(result.success).toBe(true)
      if (!result.success) return
      expect(result).not.toHaveProperty('coursesSaved', false)
    })

    it('calls set_user_enrolments with the new user and chosen courses for an instructor', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser()

      await createStudent({
        ...VALID_INPUT,
        role: 'instructor',
        date_of_birth: undefined,
        course_ids: [COURSE_ID],
      })

      expect(mockRpc).toHaveBeenCalledWith('set_user_enrolments', {
        p_user_id: NEW_USER_ID,
        p_course_ids: [COURSE_ID],
      })
    })

    it('keeps the student and returns coursesSaved:false when the enrolment RPC fails', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser()
      mockRpc.mockImplementation(async (name: string) =>
        name === 'set_user_enrolments'
          ? { error: { message: 'course_not_found' } }
          : { error: null },
      )
      vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await createStudent({ ...VALID_INPUT, course_ids: [COURSE_ID] })

      expect(result).toEqual({ success: true, id: NEW_USER_ID, coursesSaved: false })
      expect(mockDeleteUser).not.toHaveBeenCalled()
    })

    it('does not call the enrolment RPC when no course is ticked', async () => {
      mockAdmin()
      buildChain()
      mockAuthCreateUser()
      mockRpc.mockImplementation(async (name: string) =>
        name === 'set_user_enrolments' ? { error: { message: 'boom' } } : { error: null },
      )

      const result = await createStudent({ ...VALID_INPUT, course_ids: [] })

      expect(mockRpc).not.toHaveBeenCalledWith('set_user_enrolments', expect.anything())
      expect(result).toEqual({ success: true, id: NEW_USER_ID })
    })
  })

  describe('auth guard', () => {
    it('propagates the error when requireAdmin throws', async () => {
      mockRequireAdmin.mockRejectedValue(new Error('Forbidden: admin role required'))

      await expect(createStudent(VALID_INPUT)).rejects.toThrow('Forbidden: admin role required')
    })
  })
})
