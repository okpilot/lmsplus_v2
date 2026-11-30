import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
const callOrder = vi.hoisted(() => [] as string[])

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))

import { editSittingIncident } from './edit-sitting-incident'

const SITTING = '00000000-0000-4000-a000-0000000000a1'
const ID = '00000000-0000-4000-a000-0000000000b2'
const VALID = { incidentId: ID, sittingId: SITTING, category: 'technical', text: 'new text' }
const RPC = 'edit_sitting_incident'
const FALLBACK = 'Failed to edit incident'
const TOKENS: [string, string][] = [
  ['not_authenticated', 'Not authorized'],
  ['not_staff', 'Not authorized'],
  ['invalid_input', 'Invalid input'],
  ['sitting_not_found', 'This record is no longer in your sitting. Reload the page.'],
  ['sitting_not_open', 'This sitting is not open.'],
  ['incident_not_found', 'This incident no longer exists. Reload the page.'],
  ['not_author', 'Only the author or an administrator can change this.'],
]

beforeEach(() => {
  vi.resetAllMocks()
  callOrder.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockRequireStaff.mockImplementation(async () => {
    callOrder.push('requireStaff')
    return { supabase: { rpc: mockRpc }, organizationId: 'o', userId: 'u', role: 'instructor' }
  })
  mockRpc.mockImplementation(async () => {
    callOrder.push('rpc')
    return { data: null, error: null }
  })
})

describe('editSittingIncident', () => {
  it.each([
    undefined,
    {},
    { incidentId: 'x', sittingId: SITTING, category: 'other', text: 'a' },
    { incidentId: ID, sittingId: SITTING, category: 'fire', text: 'a' },
    { incidentId: ID, sittingId: SITTING, category: 'other', text: '' },
    { incidentId: ID, sittingId: SITTING, category: 'other', text: 'a'.repeat(1001) },
    { ...VALID, extra: 1 },
  ])('rejects invalid input %j without calling the RPC or revalidating (B22)', async (input) => {
    expect(await editSittingIncident(input)).toEqual({ success: false, error: 'Invalid input' })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('calls requireStaff before the RPC with exactly { p_incident_id, p_category, p_text } (B22)', async () => {
    await editSittingIncident(VALID)
    expect(callOrder).toEqual(['requireStaff', 'rpc'])
    expect(mockRpc).toHaveBeenCalledWith(RPC, {
      p_incident_id: ID,
      p_category: 'technical',
      p_text: 'new text',
    })
    expect(Object.keys(mockRpc.mock.calls[0]?.[1] ?? {}).sort()).toEqual([
      'p_category',
      'p_incident_id',
      'p_text',
    ])
  })

  it('trims the text before the RPC (B22)', async () => {
    await editSittingIncident({ ...VALID, text: '  a note  ' })
    expect(mockRpc).toHaveBeenCalledWith(RPC, {
      p_incident_id: ID,
      p_category: 'technical',
      p_text: 'a note',
    })
  })

  it('propagates a requireStaff rejection and never calls the RPC (B22)', async () => {
    mockRequireStaff.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(editSittingIncident(VALID)).rejects.toThrow('NEXT_REDIRECT')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each(TOKENS)('maps token %s to its copy, logs, no revalidate (B23)', async (token, copy) => {
    mockRpc.mockResolvedValue({ data: null, error: { message: token } })
    expect(await editSittingIncident(VALID)).toEqual({ success: false, error: copy })
    expect(console.error).toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('returns the fallback for an unknown error; the raw message only reaches console.error (B23)', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'pg: secret detail' } })
    const r = await editSittingIncident(VALID)
    expect(r).toEqual({ success: false, error: FALLBACK })
    expect(JSON.stringify(r)).not.toContain('secret')
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain('secret detail')
  })

  it('returns success and revalidates the four admin and invigilation paths (B23)', async () => {
    expect(await editSittingIncident(VALID)).toEqual({ success: true })
    const paths = mockRevalidatePath.mock.calls.map((c) => c[0])
    expect(paths).toEqual(
      expect.arrayContaining([
        '/app/admin/internal-exams',
        `/app/admin/internal-exams/sittings/${SITTING}`,
        '/app/invigilation',
        `/app/invigilation/${SITTING}`,
      ]),
    )
  })
})
