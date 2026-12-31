import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetUser, mockRpc, mockCollectUserData } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockRpc: vi.fn(),
  mockCollectUserData: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      getUser: mockGetUser,
      getClaims: async () => ({
        data: {
          claims: { sub: USER_ID, role: 'authenticated', amr: [{ method: 'password' }] },
        },
        error: null,
      }),
    },
    rpc: mockRpc,
  }),
}))

vi.mock('@/lib/gdpr/collect-user-data', () => ({ collectUserData: mockCollectUserData }))

import { exportMyData } from './gdpr-actions'

const USER_ID = 'aaaaaaaa-0000-4000-a000-000000000001'
const LIVE_ROW = [{ session_id: 'bbbbbbbb-0000-4000-a000-000000000002' }]
const PAYLOAD = { user: { id: USER_ID }, quiz_sessions: [] }

beforeEach(() => {
  vi.resetAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null })
  mockCollectUserData.mockResolvedValue(PAYLOAD)
})

describe('exportMyData during a live internal exam', () => {
  it('refuses the whole export and reads no data while an internal exam is live', async () => {
    mockRpc.mockResolvedValue({ data: LIVE_ROW, error: null })

    const result = await exportMyData()

    expect(mockRpc).toHaveBeenCalledWith('get_live_internal_exam')
    expect(result.success).toBe(false)
    expect(mockCollectUserData).toHaveBeenCalledTimes(0)
  })

  it('exports the data when no internal exam is live', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })

    const result = await exportMyData()

    expect(mockRpc).toHaveBeenCalledWith('get_live_internal_exam')
    expect(result).toEqual({ success: true, data: PAYLOAD })
  })
})
