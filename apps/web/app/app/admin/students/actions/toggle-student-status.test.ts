import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireAdmin = vi.hoisted(() => vi.fn())
const mockFrom = vi.hoisted(() => vi.fn())
const mockUpdateUserById = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@repo/db/admin', () => ({
  adminClient: {
    from: mockFrom,
    auth: { admin: { updateUserById: mockUpdateUserById } },
  },
}))

// ---- Subject under test ---------------------------------------------------

import { toggleStudentStatus } from './toggle-student-status'

// ---- Helpers ---------------------------------------------------------------

const ADMIN_ID = '00000000-0000-4000-a000-000000000001'
const STUDENT_ID = '00000000-0000-4000-a000-000000000002'

const DEACTIVATE = { id: STUDENT_ID, deactivate: true }
const REACTIVATE = { id: STUDENT_ID, deactivate: false }
const NOT_FINISHED =
  'The deactivation is not finished. The person may already be blocked. Try again.'

function mockAdmin() {
  mockRpc.mockResolvedValue({ error: null })
  mockRequireAdmin.mockResolvedValue({
    supabase: { rpc: mockRpc },
    userId: ADMIN_ID,
    organizationId: 'org-1',
  })
}

function buildFetchChain({
  fetchError = null,
  deletedAt = null,
}: {
  fetchError?: { message: string; code?: string } | null
  deletedAt?: string | null
} = {}) {
  const read = vi.fn().mockResolvedValue({
    data: fetchError ? null : { id: STUDENT_ID, deleted_at: deletedAt },
    error: fetchError,
  })
  const readFilter = vi.fn()
  const readChain = { eq: readFilter, single: read, maybeSingle: read }
  readFilter.mockReturnValue(readChain)
  const updateChain = {
    read,
    readFilter,
    update: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          select: vi.fn().mockResolvedValue({ data: [{ id: STUDENT_ID }], error: null }),
        }),
      }),
    }),
    select: vi.fn().mockReturnValue(readChain),
  }

  mockFrom.mockReturnValue(updateChain)
  return updateChain
}

// ---- Tests ----------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

describe('toggleStudentStatus', () => {
  describe('input validation', () => {
    it('returns failure when input is missing required fields', async () => {
      const result = await toggleStudentStatus({})
      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Invalid input')
    })

    it('returns failure when id is not a valid UUID', async () => {
      const result = await toggleStudentStatus({ id: 'not-a-uuid', deactivate: true })
      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Invalid input')
    })

    it.each([
      ['no direction', { id: STUDENT_ID }],
      ['a direction that is text', { id: STUDENT_ID, deactivate: 'false' }],
    ])('refuses a call with %s and changes nothing', async (_label, input) => {
      mockAdmin()
      const chain = buildFetchChain()
      mockUpdateUserById.mockResolvedValue({ error: null })

      const result = await toggleStudentStatus(input)

      expect(result).toEqual({ success: false, error: 'Invalid input' })
      expect(mockUpdateUserById).not.toHaveBeenCalled()
      expect(chain.update).not.toHaveBeenCalled()
    })
  })

  describe('self-deactivation guard', () => {
    it('returns failure when admin attempts to deactivate their own account', async () => {
      mockRequireAdmin.mockResolvedValue({
        supabase: {},
        userId: STUDENT_ID,
        organizationId: 'org-1',
      })

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Cannot deactivate your own account')
      expect(mockFrom).not.toHaveBeenCalled()
    })
  })

  describe('student not found', () => {
    it('returns failure when student does not exist (PGRST116)', async () => {
      mockAdmin()
      buildFetchChain({ fetchError: { message: 'no rows', code: 'PGRST116' } })

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Student not found')
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })

    it('returns a generic failure when fetching the student fails with a non-404 error', async () => {
      mockAdmin()
      buildFetchChain({ fetchError: { message: 'connection reset', code: 'PGRST500' } })

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Failed to update student status')
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })
  })

  describe('deactivation', () => {
    it('bans the auth user and soft-deletes the student, then revalidates', async () => {
      mockAdmin()
      buildFetchChain({ deletedAt: null })
      mockUpdateUserById.mockResolvedValue({ error: null })

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result.success).toBe(true)
      expect(mockUpdateUserById).toHaveBeenCalledWith(STUDENT_ID, { ban_duration: '876600h' })
      expect(mockRpc).toHaveBeenCalledWith('end_sign_ins', { p_user_id: STUDENT_ID })
      // The ban comes first, so no new sign-in can start in between.
      expect(mockUpdateUserById).toHaveBeenCalledBefore(mockRpc)
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/students')
    })

    it('records a user.deactivated audit event on successful deactivation', async () => {
      mockAdmin()
      buildFetchChain({ deletedAt: null })
      mockUpdateUserById.mockResolvedValue({ error: null })

      await toggleStudentStatus(DEACTIVATE)

      expect(mockRpc).toHaveBeenCalledWith('record_auth_event', {
        p_event_type: 'user.deactivated',
        p_resource_id: STUDENT_ID,
      })
    })

    it('does not record an audit event when deactivation fails', async () => {
      mockAdmin()
      buildFetchChain({ deletedAt: null })
      mockUpdateUserById.mockResolvedValue({ error: { message: 'ban failed' } })

      await toggleStudentStatus(DEACTIVATE)

      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('still succeeds when the audit event write fails (best-effort)', async () => {
      mockAdmin()
      buildFetchChain({ deletedAt: null })
      mockUpdateUserById.mockResolvedValue({ error: null })
      mockRpc.mockImplementation(async (name) => ({
        error: name === 'record_auth_event' ? { message: 'audit insert failed' } : null,
      }))
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result.success).toBe(true)
      expect(consoleSpy).toHaveBeenCalledWith(
        '[toggleStudentStatus] Audit event failed:',
        'audit insert failed',
      )
      consoleSpy.mockRestore()
    })

    it('returns failure when banning the auth user fails (DB not touched)', async () => {
      mockAdmin()
      buildFetchChain({ deletedAt: null })
      mockUpdateUserById.mockResolvedValue({ error: { message: 'ban failed' } })

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe(NOT_FINISHED)
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })

    // Another admin deactivated the person after this action read the row.
    it('reports success and keeps the ban when another admin already ended the sign-ins', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      mockAdmin()
      const chain = buildFetchChain({ deletedAt: null })
      mockUpdateUserById.mockResolvedValue({ error: null })
      mockRpc.mockImplementation(async (name) => ({
        error: name === 'end_sign_ins' ? { message: 'user_not_found' } : null,
      }))

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result).toEqual({ success: true })
      expect(mockUpdateUserById).not.toHaveBeenCalledWith(STUDENT_ID, { ban_duration: 'none' })
      expect(chain.update).toHaveBeenCalled()
    })

    it.each(['connection lost', 'admin_not_found', 'user_not_found_or_inactive'])(
      'keeps the ban and says that the deactivation is not finished when ending the sign-ins fails with %s',
      async (message) => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        mockAdmin()
        const chain = buildFetchChain({ deletedAt: null })
        mockUpdateUserById.mockResolvedValue({ error: null })
        mockRpc.mockResolvedValue({ error: { message } })

        const result = await toggleStudentStatus(DEACTIVATE)

        expect(result).toEqual({ success: false, error: NOT_FINISHED })
        expect(mockUpdateUserById.mock.calls).toEqual([[STUDENT_ID, { ban_duration: '876600h' }]])
        expect(chain.update).not.toHaveBeenCalled()
      },
    )

    it('keeps the ban and says that the deactivation is not finished when the row update fails', async () => {
      mockAdmin()
      const chain = buildFetchChain({ deletedAt: null })
      mockUpdateUserById.mockResolvedValue({ error: null })
      chain.update.mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockResolvedValue({ data: null, error: { message: 'db error' } }),
          }),
        }),
      })

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result).toEqual({ success: false, error: NOT_FINISHED })
      expect(mockUpdateUserById.mock.calls).toEqual([[STUDENT_ID, { ban_duration: '876600h' }]])
    })

    // Another admin was faster: the database finds no active person to end the sign-ins of.
    it('sets the ban again and records no second event for a person who is deactivated already', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      mockAdmin()
      buildFetchChain({ deletedAt: '2026-01-01T00:00:00Z' })
      mockUpdateUserById.mockResolvedValue({ error: null })
      mockRpc.mockImplementation(async (name) => ({
        error: name === 'end_sign_ins' ? { message: 'user_not_found' } : null,
      }))

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result).toEqual({ success: true })
      expect(mockUpdateUserById.mock.calls).toEqual([[STUDENT_ID, { ban_duration: '876600h' }]])
      expect(mockRpc).not.toHaveBeenCalledWith('record_auth_event', expect.anything())
    })
  })

  describe('reactivation', () => {
    it('unbans the auth user and clears deleted_at, then revalidates', async () => {
      mockAdmin()
      buildFetchChain({ deletedAt: '2026-01-01T00:00:00Z' })
      mockUpdateUserById.mockResolvedValue({ error: null })

      const result = await toggleStudentStatus(REACTIVATE)

      expect(result.success).toBe(true)
      expect(mockUpdateUserById).toHaveBeenCalledWith(STUDENT_ID, { ban_duration: 'none' })
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/students')
      // Reactivation is intentionally not audited (#379 scope is deactivate only).
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('returns failure when unbanning the auth user fails (DB not touched)', async () => {
      mockAdmin()
      buildFetchChain({ deletedAt: '2026-01-01T00:00:00Z' })
      mockUpdateUserById.mockResolvedValue({ error: { message: 'unban failed' } })

      const result = await toggleStudentStatus(REACTIVATE)

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Failed to reactivate student')
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    })

    it('returns failure and rolls back unban when the reactivation update fails', async () => {
      mockAdmin()
      const chain = buildFetchChain({ deletedAt: '2026-01-01T00:00:00Z' })
      mockUpdateUserById.mockResolvedValue({ error: null })
      chain.update.mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockResolvedValue({ data: null, error: { message: 'db error' } }),
          }),
        }),
      })

      const result = await toggleStudentStatus(REACTIVATE)

      expect(result.success).toBe(false)
      if (result.success) return
      expect(result.error).toBe('Failed to reactivate student')
      // Auth unban was called first, then rollback re-ban after DB failure
      expect(mockUpdateUserById).toHaveBeenCalledTimes(2)
      expect(mockUpdateUserById).toHaveBeenLastCalledWith(STUDENT_ID, { ban_duration: '876600h' })
    })
  })

  describe('auth guard', () => {
    it('propagates the error when requireAdmin throws', async () => {
      mockRequireAdmin.mockRejectedValue(new Error('Forbidden: admin role required'))

      await expect(toggleStudentStatus(REACTIVATE)).rejects.toThrow(
        'Forbidden: admin role required',
      )
    })
  })
})
