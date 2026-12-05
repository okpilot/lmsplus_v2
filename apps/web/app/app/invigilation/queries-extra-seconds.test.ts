import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))
vi.mock('next/navigation', () => ({ notFound: vi.fn(), redirect: vi.fn() }))

import { getRoster } from './queries'

const ROW = {
  entry_id: 'e-1',
  user_id: 'u-1',
  full_name: 'Bea Candidate',
  subject_short: 'MET',
  subject_name: 'Meteorology',
  status: 'running',
  session_id: 's-1',
  started_at: '2026-11-20T09:30:00Z',
  total_questions: 40,
  answered_count: 12,
  time_limit_seconds: 3600,
  extra_seconds: 600,
  last_activity: '2026-11-20T09:41:07Z',
  score: null,
  passed: null,
  admitted_at: null,
  id_checked_at: null,
  note_count: 0,
  end_reason: null,
  end_reason_text: null,
  end_actor: null,
  total_count: 1,
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireStaff.mockResolvedValue({
    supabase: { rpc: mockRpc },
    organizationId: 'org-1',
    userId: 'u1',
    role: 'instructor',
  })
})

describe('getRoster extra seconds (AC 3)', () => {
  it('maps extra_seconds to extraSeconds', async () => {
    mockRpc.mockResolvedValue({
      data: [ROW, { ...ROW, entry_id: 'e-2', extra_seconds: 0 }],
      error: null,
    })
    const r = await getRoster('00000000-0000-4000-a000-0000000000a1')
    expect(r.rows[0]?.extraSeconds).toBe(600)
    expect(r.rows[1]?.extraSeconds).toBe(0)
  })
})
