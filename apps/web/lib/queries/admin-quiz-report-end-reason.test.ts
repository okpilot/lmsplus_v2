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
  voided_at: '2026-03-12T10:10:00Z',
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireAdmin.mockResolvedValue({ supabase: {}, userId: 'a', organizationId: 'org-1' })
  mockFrom.mockImplementation(() => usersChain())
})

const summaryFor = (over: Record<string, unknown>) => {
  mockLoad.mockResolvedValue({ ok: true, session: { ...session, ...over }, answerRows: [] })
  return getAdminQuizReportSummary('sess-1')
}

describe('getAdminQuizReportSummary end reason (AC 12)', () => {
  it('maps end_reason and carries no endReasonText key', async () => {
    const s = await summaryFor({ end_reason: 'misconduct', end_reason_text: 'secret' })
    expect(s).toMatchObject({ endReason: 'misconduct' })
    expect(s).not.toHaveProperty('endReasonText')
    expect(JSON.stringify(s)).not.toContain('secret')
  })

  it.each(['admin', 'invigilator'])('maps end_actor %s to endActor', async (actor) => {
    expect(await summaryFor({ end_reason: 'misconduct', end_actor: actor })).toMatchObject({
      endActor: actor,
    })
  })

  it('maps an unknown or null end_actor to null', async () => {
    expect(await summaryFor({ end_reason: 'misconduct', end_actor: 'bogus' })).toMatchObject({
      endActor: null,
    })
    expect(await summaryFor({ end_reason: 'misconduct', end_actor: null })).toMatchObject({
      endActor: null,
    })
  })

  it('maps an unknown kind to null', async () => {
    expect(await summaryFor({ end_reason: 'bogus' })).toMatchObject({ endReason: null })
  })

  it('maps null to null', async () => {
    expect(await summaryFor({ end_reason: null })).toMatchObject({ endReason: null })
  })
})
