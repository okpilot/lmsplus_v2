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

beforeEach(() => {
  vi.resetAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null })
  mockCollectUserData.mockResolvedValue({ user: { id: USER_ID } })
})

describe('exportMyData when the live-exam check fails', () => {
  it('refuses with the generic error, reads no data and logs server-side when the RPC errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } })

    const result = await exportMyData()

    expect(result).toEqual({ success: false, error: 'Failed to export data' })
    expect(mockCollectUserData).toHaveBeenCalledTimes(0)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('refuses without reading data when the RPC returns a non-array', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValue({ data: null, error: null })

    const result = await exportMyData()

    expect(result).toEqual({ success: false, error: 'Failed to export data' })
    expect(mockCollectUserData).toHaveBeenCalledTimes(0)
    errorSpy.mockRestore()
  })
})
