import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRequireAdmin, mockRpc } = vi.hoisted(() => ({
  mockRequireAdmin: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('./admin-report-helpers', () => ({}))
vi.mock('./admin-report-session', () => ({ loadAdminReportSession: vi.fn() }))
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@repo/db/admin', () => ({ adminClient: { from: vi.fn() } }))

import { getAdminReportExtensions } from './admin-quiz-report'

const SESS = '00000000-0000-4000-a000-0000000000b2'

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireAdmin.mockResolvedValue({ supabase: { rpc: mockRpc } })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('getAdminReportExtensions', () => {
  it('returns the mapped grants through the signed-in client', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          id: 'e1',
          added_seconds: 900,
          reason: 'Fire alarm',
          granted_by_name: 'Ada',
          created_at: '2026-12-03T09:05:00Z',
        },
      ],
      error: null,
    })
    expect(await getAdminReportExtensions(SESS)).toEqual({
      status: 'ok',
      extensions: [
        {
          id: 'e1',
          addedMinutes: 15,
          grantedByName: 'Ada',
          grantedAt: '2026-12-03T09:05:00Z',
          reason: 'Fire alarm',
        },
      ],
    })
    expect(mockRpc).toHaveBeenCalledWith('list_invigilation_report_extensions', {
      p_session_id: SESS,
    })
  })

  it('returns an ok empty result for a session that is not an invigilated attempt', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'sitting_not_found' } })
    expect(await getAdminReportExtensions(SESS)).toEqual({ status: 'ok', extensions: [] })
    expect(console.error).not.toHaveBeenCalled()
  })

  it('returns a failed result and logs on any other RPC error', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    expect(await getAdminReportExtensions(SESS)).toEqual({ status: 'failed' })
    expect(console.error).toHaveBeenCalledWith(expect.any(String), 'boom')
  })
})
