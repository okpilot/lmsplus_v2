import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockAdminSignIn, mockInstructorSignIn, mockAdminRpc, mockInstructorRpc } = vi.hoisted(
  () => ({
    mockAdminSignIn: vi.fn(),
    mockInstructorSignIn: vi.fn(),
    mockAdminRpc: vi.fn(),
    mockInstructorRpc: vi.fn(),
  }),
)
vi.mock('./admin-supabase', () => ({ signInAsAdmin: mockAdminSignIn }))
vi.mock('./instructor-supabase', () => ({ signInAsInstructorClient: mockInstructorSignIn }))

import { endAttemptAs, endAttemptAsAdmin } from './ended-attempt'

beforeEach(() => {
  vi.resetAllMocks()
  mockAdminSignIn.mockResolvedValue({ rpc: mockAdminRpc })
  mockInstructorSignIn.mockResolvedValue({ rpc: mockInstructorRpc })
})

const ARGS = { p_session_id: 'sess-1', p_reason: 'misconduct', p_text: 'phone' }

describe('endAttemptAs', () => {
  it('as admin signs in as admin and calls end_internal_attempt', async () => {
    mockAdminRpc.mockResolvedValue({ error: null })
    await endAttemptAs('admin', 'sess-1', 'misconduct', 'phone')
    expect(mockAdminSignIn).toHaveBeenCalledTimes(1)
    expect(mockInstructorSignIn).not.toHaveBeenCalled()
    expect(mockAdminRpc).toHaveBeenCalledWith('end_internal_attempt', ARGS)
  })

  it('as invigilator signs in as the instructor and calls end_internal_attempt', async () => {
    mockInstructorRpc.mockResolvedValue({ error: null })
    await endAttemptAs('invigilator', 'sess-1', 'misconduct', 'phone')
    expect(mockInstructorSignIn).toHaveBeenCalledTimes(1)
    expect(mockAdminSignIn).not.toHaveBeenCalled()
    expect(mockInstructorRpc).toHaveBeenCalledWith('end_internal_attempt', ARGS)
  })

  it.each(['admin', 'invigilator'] as const)('throws when the rpc errors as %s', async (role) => {
    mockAdminRpc.mockResolvedValue({ error: { message: 'boom' } })
    mockInstructorRpc.mockResolvedValue({ error: { message: 'boom' } })
    await expect(endAttemptAs(role, 'sess-1', 'technical', 'x')).rejects.toThrow(/boom/)
  })
})

describe('endAttemptAsAdmin', () => {
  it('signs in as admin and calls end_internal_attempt with reason and text', async () => {
    mockAdminRpc.mockResolvedValue({ error: null })
    await endAttemptAsAdmin('sess-1', 'misconduct', 'phone')
    expect(mockAdminSignIn).toHaveBeenCalledTimes(1)
    expect(mockAdminRpc).toHaveBeenCalledWith('end_internal_attempt', ARGS)
  })

  it('throws when the rpc returns an error', async () => {
    mockAdminRpc.mockResolvedValue({ error: { message: 'boom' } })
    await expect(endAttemptAsAdmin('sess-1', 'technical', 'x')).rejects.toThrow(/boom/)
  })
})
