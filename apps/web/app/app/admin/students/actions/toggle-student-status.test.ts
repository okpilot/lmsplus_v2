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

function mockAdmin() {
  mockRpc.mockResolvedValue({ error: null })
  // The auth server answers; no test expects a call to it.
  mockUpdateUserById.mockResolvedValue({ error: null })
  mockRequireAdmin.mockResolvedValue({
    supabase: { rpc: mockRpc },
    userId: ADMIN_ID,
    organizationId: 'org-1',
  })
}

/** A row update that accepts any filters and then gives `answer`. */
function rowUpdate(answer: unknown) {
  const chain = {
    eq: vi.fn(),
    is: vi.fn(),
    not: vi.fn(),
    filter: vi.fn(),
    select: vi.fn().mockResolvedValue(answer),
  }
  for (const method of [chain.eq, chain.is, chain.not, chain.filter]) method.mockReturnValue(chain)
  return chain
}

const ONE_ROW = { data: [{ id: STUDENT_ID }], error: null }
const NO_ROW = { data: [], error: null }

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
    update: vi.fn().mockReturnValue(rowUpdate(ONE_ROW)),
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
    it('writes the row of the own organisation, records one event and refreshes the list', async () => {
      mockAdmin()
      const chain = buildFetchChain({ deletedAt: null })
      const row = rowUpdate(ONE_ROW)
      chain.update.mockReturnValue(row)

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result).toEqual({ success: true })
      expect(chain.update.mock.calls[0]?.[0]).toEqual({
        deleted_at: expect.any(String),
        deleted_by: ADMIN_ID,
      })
      expect(row.eq).toHaveBeenCalledWith('organization_id', 'org-1')
      // The row is the only state: no ban is written at the auth server.
      expect(mockUpdateUserById).not.toHaveBeenCalled()
      expect(mockRpc.mock.calls).toEqual([
        ['record_auth_event', { p_event_type: 'user.deactivated', p_resource_id: STUDENT_ID }],
      ])
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/students')
    })

    it('still succeeds when the audit event write fails (best-effort)', async () => {
      mockAdmin()
      buildFetchChain({ deletedAt: null })
      mockRpc.mockResolvedValue({ error: { message: 'audit insert failed' } })
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result).toEqual({ success: true })
      expect(consoleSpy).toHaveBeenCalledWith(
        '[toggleStudentStatus] Audit event failed:',
        'audit insert failed',
      )
      consoleSpy.mockRestore()
    })

    // `null`: another admin deactivated the person after this action read the row.
    it.each([
      ['another admin was first', null],
      ['the person is deactivated already', '2026-01-01T00:00:00Z'],
    ])('succeeds and records no event when %s', async (_case, deletedAt) => {
      mockAdmin()
      const chain = buildFetchChain({ deletedAt })
      chain.update.mockReturnValue(rowUpdate(NO_ROW))

      const result = await toggleStudentStatus(DEACTIVATE)

      expect(result).toEqual({ success: true })
      expect(mockRpc).not.toHaveBeenCalled()
      expect(mockUpdateUserById).not.toHaveBeenCalled()
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/students')
    })
  })

  describe('reactivation', () => {
    it('clears the deactivation and refreshes the list, with no event and no ban call', async () => {
      mockAdmin()
      const chain = buildFetchChain({ deletedAt: '2026-01-01T00:00:00Z' })

      const result = await toggleStudentStatus(REACTIVATE)

      expect(result).toEqual({ success: true })
      expect(chain.update.mock.calls[0]?.[0]).toEqual({ deleted_at: null, deleted_by: null })
      expect(mockUpdateUserById).not.toHaveBeenCalled()
      // Reactivation is intentionally not audited (#379 scope is deactivate only).
      expect(mockRpc).not.toHaveBeenCalled()
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/students')
    })

    it.each([
      ['another admin was first', '2026-01-01T00:00:00Z'],
      ['the person is active already', null],
    ])('succeeds when %s', async (_case, deletedAt) => {
      mockAdmin()
      const chain = buildFetchChain({ deletedAt })
      chain.update.mockReturnValue(rowUpdate(NO_ROW))

      const result = await toggleStudentStatus(REACTIVATE)

      expect(result).toEqual({ success: true })
      expect(mockUpdateUserById).not.toHaveBeenCalled()
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/students')
    })
  })

  it.each([
    ['deactivation', DEACTIVATE, null, 'Failed to deactivate student'],
    ['reactivation', REACTIVATE, '2026-01-01T00:00:00Z', 'Failed to reactivate student'],
  ])('reports a failed %s and records nothing', async (_case, input, deletedAt, error) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockAdmin()
    const chain = buildFetchChain({ deletedAt })
    chain.update.mockReturnValue(rowUpdate({ data: null, error: { message: 'db error' } }))

    const result = await toggleStudentStatus(input)

    expect(result).toEqual({ success: false, error })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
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
