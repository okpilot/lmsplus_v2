import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SITTING_RPC_ERRORS } from '@/app/app/admin/internal-exams/sittings/actions/sitting-action-result'

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))

import { closeSitting } from './close-sitting'

const SID = '00000000-0000-4000-a000-0000000000a1'
const RPC = 'close_exam_sitting'
const FALLBACK = 'Failed to close sitting'
const TOKENS = [
  'admin_not_found',
  'attempts_running',
  'not_admin',
  'not_authenticated',
  'sitting_closed',
  'sitting_day_ended',
  'sitting_not_due',
  'sitting_not_found',
  'sitting_not_open',
  'sitting_not_scheduled',
]
const OK_DATA = [{ codes_voided: 4, attempts_running: 1, absent_count: 2 }]

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockRequireStaff.mockResolvedValue({
    supabase: { rpc: mockRpc },
    organizationId: 'o',
    userId: 'u',
    role: 'instructor',
  })
})

describe('closeSitting (staff)', () => {
  it.each([undefined, {}, { sittingId: 'x' }, { sittingId: 5 }])(
    'rejects invalid input %j without calling the RPC',
    async (input) => {
      expect(await closeSitting(input)).toEqual({ success: false, error: 'Invalid input' })
      expect(mockRpc).not.toHaveBeenCalled()
    },
  )

  it('calls the RPC with exactly { p_sitting_id }', async () => {
    mockRpc.mockResolvedValue({ data: OK_DATA, error: null })
    await closeSitting({ sittingId: SID })
    expect(mockRpc).toHaveBeenCalledWith(RPC, { p_sitting_id: SID })
  })

  it('propagates a requireStaff rejection and never calls the RPC', async () => {
    mockRequireStaff.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(closeSitting({ sittingId: SID })).rejects.toThrow('NEXT_REDIRECT')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each(TOKENS.filter((t) => t !== 'attempts_running'))(
    'maps token %s via SITTING_RPC_ERRORS, logs, no revalidate',
    async (token) => {
      mockRpc.mockResolvedValue({ data: null, error: { message: token } })
      expect(await closeSitting({ sittingId: SID })).toEqual({
        success: false,
        error: SITTING_RPC_ERRORS[token],
      })
      expect(console.error).toHaveBeenCalled()
      expect(mockRevalidatePath).not.toHaveBeenCalled()
    },
  )

  it('maps attempts_running and revalidates the staff and admin paths', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'attempts_running' } })
    expect(await closeSitting({ sittingId: SID })).toEqual({
      success: false,
      error: SITTING_RPC_ERRORS.attempts_running,
    })
    for (const p of [
      '/app/invigilation',
      `/app/invigilation/${SID}`,
      '/app/admin/internal-exams',
      `/app/admin/internal-exams/sittings/${SID}`,
    ]) {
      expect(mockRevalidatePath).toHaveBeenCalledWith(p)
    }
  })

  it('returns the fallback for an unknown error and never the raw message', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'pg: secret detail' } })
    const r = await closeSitting({ sittingId: SID })
    expect(r).toEqual({ success: false, error: FALLBACK })
    expect(JSON.stringify(r)).not.toContain('secret')
    expect(console.error).toHaveBeenCalled()
  })

  it('returns counts and revalidates staff and admin paths', async () => {
    mockRpc.mockResolvedValue({ data: OK_DATA, error: null })
    expect(await closeSitting({ sittingId: SID })).toEqual({
      success: true,
      codesVoided: 4,
      absentCount: 2,
    })
    for (const p of [
      '/app/invigilation',
      `/app/invigilation/${SID}`,
      '/app/admin/internal-exams',
      `/app/admin/internal-exams/sittings/${SID}`,
    ]) {
      expect(mockRevalidatePath).toHaveBeenCalledWith(p)
    }
  })

  it('treats non-numeric or missing counts as 0', async () => {
    mockRpc.mockResolvedValue({ data: [{ codes_voided: '4' }], error: null })
    expect(await closeSitting({ sittingId: SID })).toEqual({
      success: true,
      codesVoided: 0,
      absentCount: 0,
    })
  })

  it('fails without revalidating when the RPC returns no row', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    expect(await closeSitting({ sittingId: SID })).toEqual({
      success: false,
      error: 'Failed to close sitting',
    })
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })
})
