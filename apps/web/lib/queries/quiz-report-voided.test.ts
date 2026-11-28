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
}

beforeEach(() => {
  vi.resetAllMocks()
  mockFetchAllRows.mockResolvedValue({ data: [], error: null })
})

describe('getQuizReportSummary voided', () => {
  it('sets voided true when the session has voided_at', async () => {
    mockFrom.mockImplementation(() =>
      chain({ data: { ...sessionRow, voided_at: '2026-03-12T10:04:00Z' } }),
    )
    expect((await getQuizReportSummary('sess-1'))?.voided).toBe(true)
  })

  it('sets voided false when voided_at is null', async () => {
    mockFrom.mockImplementation(() => chain({ data: { ...sessionRow, voided_at: null } }))
    expect((await getQuizReportSummary('sess-1'))?.voided).toBe(false)
  })
})
