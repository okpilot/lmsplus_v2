import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
const callOrder = vi.hoisted(() => [] as string[])

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))

import { deleteAttemptNote } from './delete-attempt-note'

const SITTING = '00000000-0000-4000-a000-0000000000a1'
const ID = '00000000-0000-4000-a000-0000000000b2'
const VALID = { noteId: ID, sittingId: SITTING }
const RPC = 'delete_attempt_note'
const FALLBACK = 'Failed to delete note'
const NOT_FOUND = 'This record is no longer in your sitting. Reload the page.'
const TOKENS: [string, string][] = [
  ['not_authenticated', 'Not authorized'],
  ['not_staff', 'Not authorized'],
  ['invalid_input', 'Invalid input'],
  ['sitting_not_found', NOT_FOUND],
  ['sitting_not_open', 'This sitting is not open.'],
  ['note_not_found', 'This note no longer exists. Reload the page.'],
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

describe('deleteAttemptNote', () => {
  it.each([
    undefined,
    {},
    { noteId: 'x', sittingId: SITTING },
    { noteId: ID },
    { ...VALID, extra: 1 },
  ])('rejects invalid input %j without calling the RPC or revalidating (A20)', async (input) => {
    expect(await deleteAttemptNote(input)).toEqual({ success: false, error: 'Invalid input' })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('calls requireStaff before the RPC with exactly { p_note_id } (A20)', async () => {
    await deleteAttemptNote(VALID)
    expect(callOrder).toEqual(['requireStaff', 'rpc'])
    expect(mockRpc).toHaveBeenCalledWith(RPC, { p_note_id: ID })
    expect(Object.keys(mockRpc.mock.calls[0]?.[1] ?? {}).sort()).toEqual(['p_note_id'])
  })

  it('propagates a requireStaff rejection and never calls the RPC (A20)', async () => {
    mockRequireStaff.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await expect(deleteAttemptNote(VALID)).rejects.toThrow('NEXT_REDIRECT')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each(TOKENS)('maps token %s to its copy, logs, no revalidate (A21)', async (token, copy) => {
    mockRpc.mockResolvedValue({ data: null, error: { message: token } })
    expect(await deleteAttemptNote(VALID)).toEqual({ success: false, error: copy })
    expect(console.error).toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('returns the fallback for an unknown error; the raw message only reaches console.error (A21)', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'pg: secret detail' } })
    const r = await deleteAttemptNote(VALID)
    expect(r).toEqual({ success: false, error: FALLBACK })
    expect(JSON.stringify(r)).not.toContain('secret')
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain('secret detail')
  })

  it('returns success and revalidates the four admin and invigilation paths (A21)', async () => {
    expect(await deleteAttemptNote(VALID)).toEqual({ success: true })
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
