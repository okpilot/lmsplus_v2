import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetSessionUser, mockRpc } = vi.hoisted(() => ({
  mockGetSessionUser: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('@/lib/auth/get-session-user', () => ({ getSessionUser: () => mockGetSessionUser() }))
vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({ rpc: mockRpc }),
}))

import { listMyInternalExamHistory } from './queries'

const rpcRow = {
  id: 'sess-1',
  subject_id: 'sub-A',
  subject_name: 'Air Law',
  subject_short: 'ALW',
  started_at: '2026-04-29T15:00:00.000Z',
  ended_at: '2026-04-29T16:00:00.000Z',
  score_percentage: null,
  passed: null,
  total_questions: 10,
  answered_count: 0,
  attempt_number: 1,
}

beforeEach(() => {
  vi.resetAllMocks()
  mockGetSessionUser.mockResolvedValue({ id: 'user-1' })
})

describe('listMyInternalExamHistory voided', () => {
  it('maps voided_at to voidedAt', async () => {
    mockRpc.mockResolvedValue({
      data: [{ ...rpcRow, voided_at: '2026-04-29T15:30:00.000Z' }],
      error: null,
    })
    const result = await listMyInternalExamHistory()
    expect(result.data[0]).toMatchObject({ voidedAt: '2026-04-29T15:30:00.000Z' })
  })

  it('maps a null voided_at to a null voidedAt', async () => {
    mockRpc.mockResolvedValue({ data: [{ ...rpcRow, voided_at: null }], error: null })
    const result = await listMyInternalExamHistory()
    expect(result.data[0]).toMatchObject({ voidedAt: null })
  })

  it('maps a row lacking voided_at to a null voidedAt', async () => {
    mockRpc.mockResolvedValue({ data: [rpcRow], error: null })
    const result = await listMyInternalExamHistory()
    expect(result.data[0]).toMatchObject({ voidedAt: null })
  })
})
