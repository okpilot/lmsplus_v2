import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockVerifySessionUser, mockFrom, mockRpc } = vi.hoisted(() => ({
  mockVerifySessionUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('@/lib/auth/verify-session-user', () => ({
  verifySessionUser: (client: unknown) => mockVerifySessionUser(client),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({ from: mockFrom, rpc: mockRpc }),
}))

import { getQuestionStats } from './question-stats'

beforeEach(() => {
  vi.resetAllMocks()
  mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
})

describe('getQuestionStats when the live-exam check fails', () => {
  it('refuses with a generic error, reads no response rows and logs when the RPC errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } })

    await expect(getQuestionStats('q-1')).rejects.toThrow('Failed to check the live exam')

    expect(mockFrom).toHaveBeenCalledTimes(0)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('does not call the RPC for an unauthenticated caller', async () => {
    mockVerifySessionUser.mockResolvedValue(null)

    await expect(getQuestionStats('q-1')).rejects.toThrow('Not authenticated')

    expect(mockRpc).toHaveBeenCalledTimes(0)
  })
})
