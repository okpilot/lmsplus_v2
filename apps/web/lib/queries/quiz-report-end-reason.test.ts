import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFrom, mockFetchAllRows } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockFetchAllRows: vi.fn(),
}))

vi.mock('@/lib/supabase-paginate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase-paginate')>()),
  fetchAllRows: mockFetchAllRows,
}))
vi.mock('@/lib/auth/get-session-user', () => ({
  getSessionUser: async () => ({ id: 'user-1' }),
}))
vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({ from: mockFrom, rpc: vi.fn() }),
}))

import { getQuizReportSummary } from './quiz-report'

function chain(value: unknown) {
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') return (res: (v: unknown) => void) => Promise.resolve(value).then(res)
        return () => proxy
      },
    },
  )
  return proxy
}

const sessionRow = {
  id: 'sess-1',
  mode: 'internal_exam',
  subject_id: null,
  started_at: '2026-03-12T10:00:00Z',
  ended_at: '2026-03-12T10:05:00Z',
  total_questions: 2,
  correct_count: 0,
  score_percentage: null,
  passed: null,
  time_limit_seconds: null,
  voided_at: '2026-03-12T10:04:00Z',
}

beforeEach(() => {
  vi.resetAllMocks()
  mockFetchAllRows.mockResolvedValue({ data: [], error: null })
})

const summaryFor = (over: Record<string, unknown>) => {
  mockFrom.mockImplementation(() => chain({ data: { ...sessionRow, ...over } }))
  return getQuizReportSummary('sess-1')
}

describe('getQuizReportSummary end reason (AC 12, 12a)', () => {
  it('maps end_reason and end_reason_text', async () => {
    expect(
      await summaryFor({ end_reason: 'misconduct', end_reason_text: 'Phone out' }),
    ).toMatchObject({ endReason: 'misconduct', endReasonText: 'Phone out' })
  })

  it.each(['admin', 'invigilator'])('maps end_actor %s to endActor', async (actor) => {
    expect(
      await summaryFor({ end_reason: 'misconduct', end_reason_text: 'x', end_actor: actor }),
    ).toMatchObject({ endActor: actor })
  })

  it('maps an unknown or null end_actor to null', async () => {
    expect(await summaryFor({ end_reason: 'misconduct', end_actor: 'bogus' })).toMatchObject({
      endActor: null,
    })
    expect(await summaryFor({ end_reason: 'misconduct', end_actor: null })).toMatchObject({
      endActor: null,
    })
  })

  it('maps an unknown kind to a null endReason and null text', async () => {
    expect(await summaryFor({ end_reason: 'bogus', end_reason_text: 'x' })).toMatchObject({
      endReason: null,
      endReasonText: null,
    })
  })

  it('maps null columns to null', async () => {
    expect(await summaryFor({ end_reason: null, end_reason_text: null })).toMatchObject({
      endReason: null,
      endReasonText: null,
    })
  })
})
