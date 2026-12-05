import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
const callOrder = vi.hoisted(() => [] as string[])

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))

import { extendAttempt } from './extend-attempt'

const SITTING = '00000000-0000-4000-a000-0000000000a1'
const ID = '00000000-0000-4000-a000-0000000000b2'
const VALID = { sessionId: ID, sittingId: SITTING, seconds: 600, reason: 'late start' }
const GONE = 'This attempt is no longer in your sitting. Reload the page.'
const NOT_RUNNING = 'Time can no longer be added to this attempt. Reload to see its current state.'
const LIMIT = 'This extension would go past the 30 min limit. Reload to see the time already added.'
const TOKENS: [string, string][] = [
  ['not_authenticated', 'Not authorized'],
  ['not_staff', 'Not authorized'],
  ['invalid_input', 'Invalid input'],
  ['sitting_not_found', GONE],
  ['sitting_not_open', 'This sitting is not open.'],
  ['attempt_not_running', NOT_RUNNING],
  ['extension_limit', LIMIT],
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

describe('extendAttempt (AC 2)', () => {
  it.each([
    undefined,
    {},
    { ...VALID, seconds: 120 },
    { ...VALID, seconds: 1800 },
    { ...VALID, reason: '' },
    { ...VALID, reason: '   ' },
    { ...VALID, reason: 'a'.repeat(501) },
    { ...VALID, sessionId: 'x' },
    { ...VALID, extra: 1 },
  ])('rejects invalid input %j without calling the RPC', async (input) => {
    expect(await extendAttempt(input)).toEqual({ success: false, error: 'Invalid input' })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('calls extend_internal_attempt once with exactly { p_session_id, p_seconds, p_reason }', async () => {
    await extendAttempt({ ...VALID, reason: '  late start  ' })
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('extend_internal_attempt', {
      p_session_id: ID,
      p_seconds: 600,
      p_reason: 'late start',
    })
  })

  it('calls requireStaff before the RPC', async () => {
    await extendAttempt(VALID)
    expect(callOrder).toEqual(['requireStaff', 'rpc'])
  })

  it.each(TOKENS)('maps token %s to its copy without revalidating', async (token, copy) => {
    mockRpc.mockResolvedValue({ data: null, error: { message: token } })
    expect(await extendAttempt(VALID)).toEqual({ success: false, error: copy })
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('returns a generic error for an unknown token, never the raw message', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'pg: secret detail' } })
    const r = await extendAttempt(VALID)
    expect(r.success).toBe(false)
    expect(JSON.stringify(r)).not.toContain('secret')
  })

  it('returns success and revalidates the invigilation paths for the sitting', async () => {
    expect(await extendAttempt(VALID)).toEqual({ success: true })
    const paths = mockRevalidatePath.mock.calls.map((c) => c[0])
    expect(paths).toEqual(
      expect.arrayContaining(['/app/invigilation', `/app/invigilation/${SITTING}`]),
    )
  })
})
