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
  attempt_number: null,
  voided_at: '2026-04-29T15:30:00.000Z',
  end_actor: null,
}

beforeEach(() => {
  vi.resetAllMocks()
  mockGetSessionUser.mockResolvedValue({ id: 'user-1' })
})

describe('listMyInternalExamHistory end_reason (AC 17)', () => {
  it.each(['misconduct', 'technical'])('maps end_reason %s to endReason', async (k) => {
    mockRpc.mockResolvedValue({ data: [{ ...rpcRow, end_reason: k }], error: null })
    const r = await listMyInternalExamHistory()
    expect(r.data[0]).toMatchObject({ endReason: k })
  })

  it.each(['admin', 'invigilator'])('maps end_actor %s to endActor', async (actor) => {
    mockRpc.mockResolvedValue({
      data: [{ ...rpcRow, end_reason: 'misconduct', end_actor: actor }],
      error: null,
    })
    const r = await listMyInternalExamHistory()
    expect(r.data[0]).toMatchObject({ endActor: actor })
  })

  it('maps an unknown or missing end_actor to null', async () => {
    mockRpc.mockResolvedValue({
      data: [
        { ...rpcRow, end_reason: 'misconduct', end_actor: 'bogus' },
        { ...rpcRow, end_reason: 'misconduct' },
      ],
      error: null,
    })
    const r = await listMyInternalExamHistory()
    expect(r.data[0]).toMatchObject({ endActor: null })
    expect(r.data[1]).toMatchObject({ endActor: null })
  })

  it('maps an unknown end_reason to null', async () => {
    mockRpc.mockResolvedValue({ data: [{ ...rpcRow, end_reason: 'bogus' }], error: null })
    const r = await listMyInternalExamHistory()
    expect(r.data[0]).toMatchObject({ endReason: null })
  })

  it('maps a missing end_reason to null', async () => {
    mockRpc.mockResolvedValue({ data: [rpcRow], error: null })
    const r = await listMyInternalExamHistory()
    expect(r.data[0]).toMatchObject({ endReason: null })
  })

  it('returns an empty list for no rows', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    const r = await listMyInternalExamHistory()
    expect(r.data).toEqual([])
  })
})
