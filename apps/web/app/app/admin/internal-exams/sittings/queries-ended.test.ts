import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireAdmin = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@repo/db/admin', () => ({ adminClient: { from: vi.fn() } }))

import { listSittings } from './queries'

const RPC_ROW = {
  id: '00000000-0000-4000-a000-0000000000a1',
  scheduled_at: '2026-11-20T09:30:00Z',
  mode: 'remote',
  status: 'closed',
  invigilator_id: 'inv-1',
  invigilator_name: 'Ann Instructor',
  invigilator_active: false,
  permitted_materials: null,
  started_at: null,
  closed_at: null,
  candidates: 5,
  entries: 7,
  entries_without_code: 0,
  entries_finished: 2,
  entries_absent: 1,
  entries_ended: 3,
  ended_automatically: false,
  total_count: 1,
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireAdmin.mockResolvedValue({
    supabase: { rpc: mockRpc, from: vi.fn() },
    organizationId: 'org-001',
    userId: 'a',
  })
})

describe('listSittings entries_ended (AC 18)', () => {
  it('maps entries_ended to entriesEnded', async () => {
    mockRpc.mockResolvedValue({ data: [RPC_ROW], error: null })
    const r = await listSittings('past')
    expect(r.rows[0]).toMatchObject({ entriesEnded: 3 })
  })
})
