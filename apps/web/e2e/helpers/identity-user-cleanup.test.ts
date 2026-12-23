import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetAdminClient, mockFind, mockUpdate } = vi.hoisted(() => ({
  mockGetAdminClient: vi.fn(),
  mockFind: vi.fn(),
  mockUpdate: vi.fn(),
}))

vi.mock('./supabase', () => ({ getAdminClient: mockGetAdminClient }))

import { cleanupIdentityUsers } from './identity-user-cleanup'

const two = { data: [{ id: 'u1' }, { id: 'u2' }], error: null }
const fail = (message: string) => ({ data: null, error: { message } })

/** Answers the update of each table. */
function answers(changes: unknown, users: unknown = two) {
  mockUpdate.mockImplementation(async (table: string) => (table === 'users' ? users : changes))
}

beforeEach(() => {
  vi.resetAllMocks()
  mockFind.mockResolvedValue(two)
  answers({ data: [], error: null })
  mockGetAdminClient.mockReturnValue({
    from: (table: string) => ({
      select: () => ({ like: (...args: unknown[]) => ({ is: () => mockFind(...args) }) }),
      update: () => ({
        in: (column: string, ids: string[]) => ({
          is: () => ({ select: () => mockUpdate(table, column, ids) }),
        }),
      }),
    }),
  })
})

describe('cleanupIdentityUsers', () => {
  it('soft-deletes the changes and then the marked users, also without any change', async () => {
    await cleanupIdentityUsers()

    expect(mockFind).toHaveBeenCalledWith('email', 'e2e-identity-%')
    expect(mockUpdate.mock.calls).toEqual([
      ['user_identity_changes', 'user_id', ['u1', 'u2']],
      ['users', 'id', ['u1', 'u2']],
    ])
  })

  it.each([[[]], [null]])('changes nothing when the lookup returns %j', async (data) => {
    mockFind.mockResolvedValue({ data, error: null })
    await cleanupIdentityUsers()
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('throws when the lookup fails', async () => {
    mockFind.mockResolvedValue(fail('find boom'))
    await expect(cleanupIdentityUsers()).rejects.toThrow('cleanupIdentityUsers: find boom')
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('still soft-deletes the users when the changes fail, then throws', async () => {
    answers(fail('changes boom'))
    await expect(cleanupIdentityUsers()).rejects.toThrow('user_identity_changes: changes boom')
    expect(mockUpdate).toHaveBeenCalledTimes(2)
  })

  it('throws when the users cannot be updated', async () => {
    answers({ data: [], error: null }, fail('user boom'))
    await expect(cleanupIdentityUsers()).rejects.toThrow('users: user boom')
  })

  it.each([
    [[{ id: 'u1' }], '1 of 2'],
    [null, '0 of 2'],
  ])('throws when the update of the users returns %j', async (data, count) => {
    answers({ data: [], error: null }, { data, error: null })
    await expect(cleanupIdentityUsers()).rejects.toThrow(`users: ${count} rows updated`)
  })

  it('does every step when calls throw, then throws all the errors', async () => {
    mockUpdate.mockRejectedValueOnce(new Error('changes down')).mockRejectedValueOnce('users down')
    await expect(cleanupIdentityUsers()).rejects.toThrow(
      'user_identity_changes: changes down; users: users down',
    )
  })
})
