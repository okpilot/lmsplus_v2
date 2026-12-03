import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))
vi.mock('next/navigation', () => ({ notFound: vi.fn(), redirect: vi.fn() }))

import { getRoster } from './queries'

const SID = '00000000-0000-4000-a000-0000000000a1'
const ROW = {
  entry_id: 'e-1',
  user_id: 'u-1',
  full_name: 'Bea Candidate',
  subject_short: 'MET',
  subject_name: 'Meteorology',
  status: 'finished',
  session_id: 's-1',
  started_at: '2026-11-20T09:30:00Z',
  total_questions: 40,
  answered_count: 40,
  time_limit_seconds: 3600,
  last_activity: '2026-11-20T09:41:07Z',
  score: 80,
  passed: true,
  admitted_at: null,
  id_checked_at: null,
  note_count: 0,
  end_reason: null,
  end_reason_text: null,
  end_actor: null,
  total_count: 1,
  ended_at: '2026-11-20T10:00:00Z',
  email: 'bea@example.com',
  code: 'ABCD-1234',
  code_expires_at: '2026-11-20T23:59:59Z',
  code_emailed_at: '2026-11-19T08:00:00Z',
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireStaff.mockResolvedValue({
    supabase: { rpc: mockRpc },
    organizationId: 'org-1',
    userId: 'u1',
    role: 'admin',
  })
})

describe('getRoster open-roster details (#1916)', () => {
  it('maps ended_at, subject_name, email, code, validity and sent-at to camelCase', async () => {
    mockRpc.mockResolvedValue({ data: [ROW], error: null })
    const r = await getRoster(SID)
    expect(r.rows[0]).toMatchObject({
      endedAt: '2026-11-20T10:00:00Z',
      subjectName: 'Meteorology',
      email: 'bea@example.com',
      code: 'ABCD-1234',
      codeExpiresAt: '2026-11-20T23:59:59Z',
      codeEmailedAt: '2026-11-19T08:00:00Z',
    })
  })

  it('maps NULL email, code and timestamps to null', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          ...ROW,
          ended_at: null,
          email: null,
          code: null,
          code_expires_at: null,
          code_emailed_at: null,
        },
      ],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.rows[0]).toMatchObject({
      endedAt: null,
      email: null,
      code: null,
      codeExpiresAt: null,
      codeEmailedAt: null,
    })
  })
})
