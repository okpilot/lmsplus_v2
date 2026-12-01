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
  status: 'voided_attempt',
  session_id: 's-1',
  started_at: '2026-11-20T09:30:00Z',
  total_questions: 40,
  answered_count: 12,
  time_limit_seconds: 3600,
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

describe('getRoster end reason mapping (AC 8)', () => {
  it('maps end_reason and end_reason_text', async () => {
    mockRpc.mockResolvedValue({
      data: [{ ...ROW, end_reason: 'misconduct', end_reason_text: 'Phone out' }],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.rows[0]).toMatchObject({ endReason: 'misconduct', endReasonText: 'Phone out' })
  })

  it.each(['admin', 'invigilator'])('maps end_actor %s to endActor', async (actor) => {
    mockRpc.mockResolvedValue({
      data: [{ ...ROW, end_reason: 'misconduct', end_reason_text: 't', end_actor: actor }],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.rows[0]).toMatchObject({ endActor: actor })
  })

  it('maps an unknown or null end_actor to null', async () => {
    mockRpc.mockResolvedValue({
      data: [
        { ...ROW, end_reason: 'misconduct', end_actor: 'bogus' },
        { ...ROW, end_reason: 'misconduct', end_actor: null },
      ],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.rows[0]).toMatchObject({ endActor: null })
    expect(r.rows[1]).toMatchObject({ endActor: null })
  })

  it('maps an unknown kind to null for both fields', async () => {
    mockRpc.mockResolvedValue({
      data: [{ ...ROW, end_reason: 'bogus', end_reason_text: 'secret' }],
      error: null,
    })
    const r = await getRoster(SID)
    expect(r.rows[0]).toMatchObject({ endReason: null, endReasonText: null })
  })

  it('maps null columns to null', async () => {
    mockRpc.mockResolvedValue({ data: [ROW], error: null })
    const r = await getRoster(SID)
    expect(r.rows[0]).toMatchObject({ endReason: null, endReasonText: null })
  })
})
