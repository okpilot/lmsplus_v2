import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
const callOrder = vi.hoisted(() => [] as string[])

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))

import { addSittingIncident } from './add-sitting-incident'

const SITTING = '00000000-0000-4000-a000-0000000000a1'
const VALID = { sittingId: SITTING, category: 'disturbance', text: 'a note' }
const RPC = 'add_sitting_incident'
const FALLBACK = 'Failed to log incident'
const TOKENS: [string, string][] = [
  ['not_authenticated', 'Not authorized'],
  ['not_staff', 'Not authorized'],
  ['invalid_input', 'Invalid input'],
  ['sitting_not_found', 'Sitting not found'],
  ['sitting_not_open', 'This sitting is not open.'],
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

describe('addSittingIncident', () => {
  it.each([
    undefined,
    {},
    { sittingId: 'x', category: 'other', text: 'a' },
    { sittingId: SITTING, category: 'fire', text: 'a' },
    { sittingId: SITTING, category: 'other', text: '   ' },
    { sittingId: SITTING, category: 'other', text: 'a'.repeat(1001) },
    { ...VALID, extra: 1 },
  ])('rejects invalid input %j without calling the RPC or revalidating (B4)', async (input) => {
    expect(await addSittingIncident(input)).toEqual({ success: false, error: 'Invalid input' })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('calls requireStaff before the RPC with exactly { p_sitting_id, p_category, p_text } (B4)', async () => {
    await addSittingIncident(VALID)
    expect(callOrder).toEqual(['requireStaff', 'rpc'])
    expect(mockRpc).toHaveBeenCalledWith(RPC, {
      p_sitting_id: SITTING,
      p_category: 'disturbance',
      p_text: 'a note',
    })
    expect(Object.keys(mockRpc.mock.calls[0]?.[1] ?? {}).sort()).toEqual([
      'p_category',
      'p_sitting_id',
      'p_text',
    ])
  })

  it('trims the text before the RPC (B4)', async () => {
    await addSittingIncident({ ...VALID, text: '  a note  ' })
    expect(mockRpc).toHaveBeenCalledWith(RPC, {
      p_sitting_id: SITTING,
      p_category: 'disturbance',
      p_text: 'a note',
    })
  })

  it('propagates a requireStaff rejection and never calls the RPC (B4)', async () => {
    mockRequireStaff.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(addSittingIncident(VALID)).rejects.toThrow('NEXT_REDIRECT')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each(TOKENS)('maps token %s to its copy, logs, no revalidate (B5)', async (token, copy) => {
    mockRpc.mockResolvedValue({ data: null, error: { message: token } })
    expect(await addSittingIncident(VALID)).toEqual({ success: false, error: copy })
    expect(console.error).toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('returns the fallback for an unknown error; the raw message only reaches console.error (B5)', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'pg: secret detail' } })
    const r = await addSittingIncident(VALID)
    expect(r).toEqual({ success: false, error: FALLBACK })
    expect(JSON.stringify(r)).not.toContain('secret')
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain('secret detail')
  })

  it('returns success and revalidates the four admin and invigilation paths (B5)', async () => {
    expect(await addSittingIncident(VALID)).toEqual({ success: true })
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
