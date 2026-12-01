import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockLoad, mockRequireAdmin, mockFrom } = vi.hoisted(() => ({
  mockLoad: vi.fn(),
  mockRequireAdmin: vi.fn(),
  mockFrom: vi.fn(),
}))

vi.mock('./admin-report-session', () => ({ loadAdminReportSession: mockLoad }))
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@repo/db/admin', () => ({ adminClient: { from: mockFrom } }))

import { getAdminQuizReportSummary } from './admin-quiz-report'

function usersChain() {
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then')
          return (res: (v: unknown) => void) =>
            Promise.resolve({ data: { full_name: 'Alice' }, error: null }).then(res)
        return () => proxy
      },
    },
  )
  return proxy
}

const session = {
  id: 'sess-1',
  mode: 'internal_exam',
  subject_id: null,
  started_at: '2026-03-12T10:00:00Z',
  ended_at: '2026-03-12T10:15:00Z',
  total_questions: 3,
  correct_count: 0,
  score_percentage: null,
  student_id: 'stu-1',
  passed: null,
  time_limit_seconds: null,
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireAdmin.mockResolvedValue({ supabase: {}, userId: 'a', organizationId: 'org-1' })
  mockFrom.mockImplementation(() => usersChain())
})

describe('getAdminQuizReportSummary voided', () => {
  it('sets voided true when the session has voided_at', async () => {
    mockLoad.mockResolvedValue({
      ok: true,
      session: { ...session, voided_at: '2026-03-12T10:10:00Z' },
      answerRows: [],
    })
    expect((await getAdminQuizReportSummary('sess-1'))?.voided).toBe(true)
  })

  it('sets voided false when voided_at is null', async () => {
    mockLoad.mockResolvedValue({
      ok: true,
      session: { ...session, voided_at: null },
      answerRows: [],
    })
    expect((await getAdminQuizReportSummary('sess-1'))?.voided).toBe(false)
  })
})
