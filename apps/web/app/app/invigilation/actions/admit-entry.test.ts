import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SITTING_RPC_ERRORS } from '@/app/app/admin/internal-exams/sittings/actions/sitting-action-result'

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))

import { admitEntry } from './admit-entry'

const SID = '00000000-0000-4000-a000-0000000000a1'
const EID = '00000000-0000-4000-a000-0000000000b2'
const VALID = { entryId: EID, sittingId: SID }
const RPC = 'admit_sitting_entry'
const FALLBACK = 'Failed to admit candidate'
const TOKENS = ['not_authenticated', 'not_staff', 'invalid_input']
const STALE = ['sitting_closed', 'sitting_day_ended', 'sitting_not_open']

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

describe('admitEntry', () => {
  it.each([
    undefined,
    {},
    { entryId: EID },
    { entryId: 'x', sittingId: SID },
    { entryId: EID, sittingId: 'x' },
    { ...VALID, extra: 1 },
  ])('rejects invalid input %j without calling the RPC', async (input) => {
    expect(await admitEntry(input)).toEqual({ success: false, error: 'Invalid input' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('calls requireStaff then the RPC with exactly { p_entry_id }', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    await admitEntry(VALID)
    expect(mockRequireStaff).toHaveBeenCalled()
    expect(mockRpc).toHaveBeenCalledWith(RPC, { p_entry_id: EID })
  })

  it('propagates a requireStaff rejection and never calls the RPC', async () => {
    mockRequireStaff.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(admitEntry(VALID)).rejects.toThrow('NEXT_REDIRECT')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each(TOKENS)('maps token %s via SITTING_RPC_ERRORS, logs, no revalidate', async (token) => {
    mockRpc.mockResolvedValue({ data: null, error: { message: token } })
    expect(await admitEntry(VALID)).toEqual({ success: false, error: SITTING_RPC_ERRORS[token] })
    expect(console.error).toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it.each(STALE)('maps token %s via SITTING_RPC_ERRORS, logs, revalidates', async (token) => {
    mockRpc.mockResolvedValue({ data: null, error: { message: token } })
    expect(await admitEntry(VALID)).toEqual({ success: false, error: SITTING_RPC_ERRORS[token] })
    expect(console.error).toHaveBeenCalled()
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/app/invigilation/${SID}`)
  })

  it('maps entry_has_attempt to the reload message, logs, revalidates', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'entry_has_attempt' } })
    expect(await admitEntry(VALID)).toEqual({
      success: false,
      error: 'This candidate has already started. Reload the page.',
    })
    expect(console.error).toHaveBeenCalled()
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/app/invigilation/${SID}`)
  })

  it('maps sitting_not_found to the reload message, logs, revalidates', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'sitting_not_found' } })
    expect(await admitEntry(VALID)).toEqual({
      success: false,
      error: 'This candidate or sitting is no longer available to you. Reload the page.',
    })
    expect(console.error).toHaveBeenCalled()
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/app/invigilation/${SID}`)
  })

  it('returns the fallback for an unknown error and never the raw message', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'pg: secret detail' } })
    const r = await admitEntry(VALID)
    expect(r).toEqual({ success: false, error: FALLBACK })
    expect(JSON.stringify(r)).not.toContain('secret')
    expect(console.error).toHaveBeenCalled()
  })

  it('returns { success: true } (null data) and revalidates staff and admin paths', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    expect(await admitEntry(VALID)).toEqual({ success: true })
    for (const p of [
      '/app/invigilation',
      `/app/invigilation/${SID}`,
      '/app/admin/internal-exams',
      `/app/admin/internal-exams/sittings/${SID}`,
    ]) {
      expect(mockRevalidatePath).toHaveBeenCalledWith(p)
    }
  })
})
