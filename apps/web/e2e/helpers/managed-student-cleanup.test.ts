import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetAdminClient, mockFind, mockDeleteChanges, mockDeleteUser } = vi.hoisted(() => ({
  mockGetAdminClient: vi.fn(),
  mockFind: vi.fn(),
  mockDeleteChanges: vi.fn(),
  mockDeleteUser: vi.fn(),
}))

vi.mock('./supabase', () => ({ getAdminClient: mockGetAdminClient }))

import { cleanupE2eStudents } from './managed-student-cleanup'

const ok = { error: null }
const fail = (message: string) => ({ data: null, error: { message } })

beforeEach(() => {
  vi.resetAllMocks()
  mockFind.mockResolvedValue({ data: [{ id: 'u1' }, { id: 'u2' }], error: null })
  mockDeleteChanges.mockResolvedValue({ data: [], error: null })
  mockDeleteUser.mockResolvedValue(ok)
  mockGetAdminClient.mockReturnValue({
    from: (table: string) =>
      table === 'users'
        ? { select: () => ({ like: mockFind }) }
        : {
            delete: () => ({
              in: (column: string, ids: string[]) => ({
                select: () => mockDeleteChanges(table, column, ids),
              }),
            }),
          },
    auth: { admin: { deleteUser: mockDeleteUser } },
  })
})

describe('cleanupE2eStudents', () => {
  it('deletes the identity changes of the marked students before the users', async () => {
    await cleanupE2eStudents()

    expect(mockFind).toHaveBeenCalledWith('email', 'e2e-student-mgmt-%')
    expect(mockDeleteChanges).toHaveBeenCalledWith('user_identity_changes', 'user_id', ['u1', 'u2'])
    expect(mockDeleteUser.mock.calls).toEqual([['u1'], ['u2']])
    expect(mockDeleteChanges.mock.invocationCallOrder[0]).toBeLessThan(
      mockDeleteUser.mock.invocationCallOrder[0] ?? 0,
    )
  })

  it.each([[[]], [null]])('deletes nothing when the lookup returns %j', async (data) => {
    mockFind.mockResolvedValue({ data, error: null })
    await cleanupE2eStudents()
    expect(mockDeleteChanges).not.toHaveBeenCalled()
    expect(mockDeleteUser).not.toHaveBeenCalled()
  })

  it('throws when the lookup fails', async () => {
    mockFind.mockResolvedValue(fail('find boom'))
    await expect(cleanupE2eStudents()).rejects.toThrow('cleanupE2eStudents: find boom')
    expect(mockDeleteUser).not.toHaveBeenCalled()
  })

  it('still deletes the users when the identity changes fail, then throws', async () => {
    mockDeleteChanges.mockResolvedValue(fail('changes boom'))
    await expect(cleanupE2eStudents()).rejects.toThrow('cleanupE2eStudents changes: changes boom')
    expect(mockDeleteUser).toHaveBeenCalledTimes(2)
  })

  it('goes on with the next user when one delete fails, then throws', async () => {
    mockDeleteUser.mockResolvedValueOnce(fail('user boom'))
    await expect(cleanupE2eStudents()).rejects.toThrow('cleanupE2eStudents u1: user boom')
    expect(mockDeleteUser).toHaveBeenCalledTimes(2)
  })

  it('does every step when calls throw, then throws all the errors', async () => {
    mockDeleteChanges.mockRejectedValue(new Error('changes down'))
    mockDeleteUser.mockRejectedValueOnce('user down')
    await expect(cleanupE2eStudents()).rejects.toThrow(
      'cleanupE2eStudents changes: changes down; u1: user down',
    )
    expect(mockDeleteUser).toHaveBeenCalledTimes(2)
  })
})
