import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
const callOrder = vi.hoisted(() => [] as string[])

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))

import { endAttempt } from './end-attempt'

const SITTING = '00000000-0000-4000-a000-0000000000a1'
const ID = '00000000-0000-4000-a000-0000000000b2'
const VALID = { sessionId: ID, sittingId: SITTING, reason: 'technical', text: 'power cut' }
const GONE = 'This attempt is no longer in your sitting. Reload the page.'
const ENDED = 'This attempt can no longer be ended here. Reload to see its current state.'
const TOKENS: [string, string][] = [
  ['not_authenticated', 'Not authorized'],
  ['not_staff', 'Not authorized'],
  ['invalid_input', 'Invalid input'],
  ['sitting_not_found', GONE],
  ['sitting_not_open', 'This sitting is not open.'],
  ['attempt_not_running', ENDED],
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

describe('endAttempt', () => {
  it.each([
    undefined,
    {},
    { ...VALID, reason: undefined },
    { ...VALID, reason: 'other' },
    { ...VALID, text: '' },
    { ...VALID, text: '   ' },
    { ...VALID, text: 'a'.repeat(501) },
    { ...VALID, sessionId: 'x' },
    { ...VALID, sittingId: 'x' },
    { ...VALID, extra: 1 },
  ])('rejects invalid input %j without calling the RPC (AC 1)', async (input) => {
    expect(await endAttempt(input)).toEqual({ success: false, error: 'Invalid input' })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('calls the RPC once with exactly { p_session_id, p_reason, p_text } (AC 2)', async () => {
    await endAttempt(VALID)
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('end_internal_attempt', {
      p_session_id: ID,
      p_reason: 'technical',
      p_text: 'power cut',
    })
    expect(Object.keys(mockRpc.mock.calls[0]?.[1] ?? {}).sort()).toEqual([
      'p_reason',
      'p_session_id',
      'p_text',
    ])
  })

  it('trims the text and accepts 500 chars (AC 2)', async () => {
    await endAttempt({ ...VALID, text: '  x  ' })
    expect(mockRpc).toHaveBeenLastCalledWith(
      'end_internal_attempt',
      expect.objectContaining({ p_text: 'x' }),
    )
    expect(await endAttempt({ ...VALID, text: 'a'.repeat(500) })).toEqual({ success: true })
  })

  it('calls requireStaff before the RPC (AC 3)', async () => {
    await endAttempt(VALID)
    expect(callOrder).toEqual(['requireStaff', 'rpc'])
  })

  it.each(TOKENS)('maps token %s to its copy without revalidating (AC 3)', async (token, copy) => {
    mockRpc.mockResolvedValue({ data: null, error: { message: token } })
    expect(await endAttempt(VALID)).toEqual({ success: false, error: copy })
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('returns "Failed to end exam" for an unknown error, never the raw message (AC 3)', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'pg: secret detail' } })
    const r = await endAttempt(VALID)
    expect(r).toEqual({ success: false, error: 'Failed to end exam' })
    expect(JSON.stringify(r)).not.toContain('secret')
  })

  it('returns success and revalidates the invigilation and admin paths (AC 3)', async () => {
    expect(await endAttempt(VALID)).toEqual({ success: true })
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
