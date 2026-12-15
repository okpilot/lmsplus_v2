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

function emptyChain() {
  const awaitable = {
    // biome-ignore lint/suspicious/noThenProperty: intentional thenable for Supabase chain mock
    then: (resolve: (v: unknown) => void) =>
      Promise.resolve({ data: [], error: null }).then(resolve),
  }
  return new Proxy(awaitable as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'then') return target.then
      return () => emptyChain()
    },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mockVerifySessionUser.mockResolvedValue({ id: 'user-1' })
  mockFrom.mockReturnValue(emptyChain())
})

describe('getQuestionStats during a live internal exam', () => {
  it('refuses and reads no response rows while an internal exam is live', async () => {
    mockRpc.mockResolvedValue({ data: [{ session_id: 's-1' }], error: null })

    await expect(getQuestionStats('q-1')).rejects.toThrow(/live|exam/i)

    expect(mockRpc).toHaveBeenCalledWith('get_live_internal_exam')
    expect(mockFrom).toHaveBeenCalledTimes(0)
  })

  it('returns the stats when no internal exam is live', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })

    const stats = await getQuestionStats('q-1')

    expect(mockRpc).toHaveBeenCalledWith('get_live_internal_exam')
    expect(stats).toEqual({ timesSeen: 0, correctCount: 0, incorrectCount: 0, lastAnswered: null })
  })
})
