import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))

import { startSitting } from './start-sitting'

const SID = '00000000-0000-4000-a000-0000000000a1'

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireStaff.mockResolvedValue({ supabase: { rpc: mockRpc } })
})

describe('startSitting empty RPC row', () => {
  it.each([[null], [[]]])('fails without revalidating when data is %j', async (data) => {
    mockRpc.mockResolvedValue({ data, error: null })
    expect(await startSitting({ sittingId: SID })).toEqual({
      success: false,
      error: 'Failed to start sitting',
    })
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })
})
