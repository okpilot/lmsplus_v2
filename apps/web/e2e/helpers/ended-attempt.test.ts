import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSignIn, mockRpc } = vi.hoisted(() => ({ mockSignIn: vi.fn(), mockRpc: vi.fn() }))
vi.mock('./admin-supabase', () => ({ signInAsAdmin: mockSignIn }))

import { endAttemptAsAdmin } from './ended-attempt'

beforeEach(() => {
  vi.resetAllMocks()
  mockSignIn.mockResolvedValue({ rpc: mockRpc })
})

describe('endAttemptAsAdmin', () => {
  it('signs in as admin and calls end_internal_attempt with reason and text', async () => {
    mockRpc.mockResolvedValue({ error: null })
    await endAttemptAsAdmin('sess-1', 'misconduct', 'phone')
    expect(mockSignIn).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('end_internal_attempt', {
      p_session_id: 'sess-1',
      p_reason: 'misconduct',
      p_text: 'phone',
    })
  })

  it('throws when the rpc returns an error', async () => {
    mockRpc.mockResolvedValue({ error: { message: 'boom' } })
    await expect(endAttemptAsAdmin('sess-1', 'technical', 'x')).rejects.toThrow(/boom/)
  })
})
