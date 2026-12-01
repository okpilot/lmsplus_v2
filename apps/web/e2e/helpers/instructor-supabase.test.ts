import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
})

import {
  ensureInstructorTestUser,
  INSTRUCTOR_TEST_EMAIL,
  INSTRUCTOR_TEST_PASSWORD,
  signInAsInstructorClient,
} from './instructor-supabase'

const { mockCreateClient } = vi.hoisted(() => ({ mockCreateClient: vi.fn() }))

vi.mock('@supabase/supabase-js', () => ({ createClient: mockCreateClient }))

beforeEach(() => {
  vi.resetAllMocks()
})

function buildChain(returnValue: unknown) {
  const awaitable = {
    // biome-ignore lint/suspicious/noThenProperty: required to make Supabase mock awaitable
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
      Promise.resolve(returnValue).then(resolve, reject),
  }
  return new Proxy(awaitable as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'then') return target.then
      return (..._args: unknown[]) => buildChain(returnValue)
    },
  })
}

type Opts = {
  org?: { data: { id: string } | null; error: { message: string } | null }
  userRow?: {
    data: { id: string; organization_id: string; role: string } | null
    error: { message: string; code?: string } | null
  }
  signIn?: { error: { code?: string; message: string } | null }
  updateRowError?: { message: string } | null
  createUserResult?: { data: { user: { id: string } } | null; error: { message: string } | null }
  insertError?: { message: string } | null
}

function build(opts: Opts) {
  const {
    org = { data: { id: 'org-1' }, error: null },
    userRow = { data: null, error: { message: 'no rows', code: 'PGRST116' } },
    signIn = { error: null },
    updateRowError = null,
    createUserResult = { data: { user: { id: 'new-instructor' } }, error: null },
    insertError = null,
  } = opts
  const updateUserById = vi.fn().mockResolvedValue({ error: null })
  const createUser = vi.fn().mockResolvedValue(createUserResult)
  const deleteUser = vi.fn().mockResolvedValue({ error: null })
  const update = vi.fn(() => buildChain({ error: updateRowError }))
  const insert = vi.fn(() => buildChain({ error: insertError }))
  mockCreateClient.mockReturnValue({
    from: (table: string) => {
      if (table === 'organizations') return buildChain(org)
      if (table === 'users') {
        return {
          select: () => buildChain(userRow),
          insert,
          update,
        }
      }
      return buildChain({ data: [], error: null })
    },
    auth: {
      signInWithPassword: vi.fn().mockResolvedValue(signIn),
      admin: { updateUserById, createUser, deleteUser },
    },
  })
  return { updateUserById, createUser, deleteUser, update, insert }
}

describe('ensureInstructorTestUser', () => {
  it('throws when the org is missing', async () => {
    build({ org: { data: null, error: null } })
    await expect(ensureInstructorTestUser()).rejects.toThrow('Egmont Aviation org not found')
  })

  it('throws when the org query fails', async () => {
    build({ org: { data: null, error: { message: 'down' } } })
    await expect(ensureInstructorTestUser()).rejects.toThrow(
      'ensureInstructorTestUser org query: down',
    )
  })

  it('returns the existing instructor without resetting a working password', async () => {
    const { updateUserById, update } = build({
      userRow: { data: { id: 'u1', organization_id: 'org-1', role: 'instructor' }, error: null },
    })
    await expect(ensureInstructorTestUser()).resolves.toEqual({ orgId: 'org-1', userId: 'u1' })
    expect(updateUserById).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('resets a drifted password', async () => {
    const { updateUserById } = build({
      userRow: { data: { id: 'u1', organization_id: 'org-1', role: 'instructor' }, error: null },
      signIn: { error: { code: 'invalid_credentials', message: 'bad' } },
    })
    await ensureInstructorTestUser()
    expect(updateUserById).toHaveBeenCalledWith('u1', { password: INSTRUCTOR_TEST_PASSWORD })
  })

  it('corrects a wrong role', async () => {
    const { update } = build({
      userRow: { data: { id: 'u1', organization_id: 'org-1', role: 'student' }, error: null },
    })
    await ensureInstructorTestUser()
    expect(update).toHaveBeenCalledWith({ role: 'instructor', organization_id: 'org-1' })
  })

  it('throws when the role update fails', async () => {
    build({
      userRow: { data: { id: 'u1', organization_id: 'org-1', role: 'student' }, error: null },
      updateRowError: { message: 'nope' },
    })
    await expect(ensureInstructorTestUser()).rejects.toThrow(
      'ensureInstructorTestUser update role/org: nope',
    )
  })

  it('throws on a non-PGRST116 lookup error', async () => {
    build({ userRow: { data: null, error: { message: 'timeout', code: '08001' } } })
    await expect(ensureInstructorTestUser()).rejects.toThrow(
      'ensureInstructorTestUser user lookup: timeout',
    )
  })

  it('creates the auth user and users row when absent', async () => {
    const { createUser, insert } = build({})
    const r = await ensureInstructorTestUser()
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'new-instructor',
        organization_id: 'org-1',
        email: INSTRUCTOR_TEST_EMAIL,
        role: 'instructor',
      }),
    )
    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: INSTRUCTOR_TEST_EMAIL,
        password: INSTRUCTOR_TEST_PASSWORD,
        email_confirm: true,
      }),
    )
    expect(r.userId).toBe('new-instructor')
  })

  it('rolls back the auth user when the users insert fails', async () => {
    const { deleteUser } = build({ insertError: { message: 'dup' } })
    await expect(ensureInstructorTestUser()).rejects.toThrow('ensureInstructorTestUser insert: dup')
    expect(deleteUser).toHaveBeenCalledWith('new-instructor')
  })
})

describe('signInAsInstructorClient', () => {
  it('signs in with the instructor credentials on a non-persisting client and returns it', async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({ error: null })
    const client = { auth: { signInWithPassword } }
    mockCreateClient.mockReturnValue(client)
    await expect(signInAsInstructorClient()).resolves.toBe(client)
    expect(signInWithPassword).toHaveBeenCalledWith({
      email: INSTRUCTOR_TEST_EMAIL,
      password: INSTRUCTOR_TEST_PASSWORD,
    })
    expect(mockCreateClient.mock.calls[0]?.[2]).toMatchObject({ auth: { persistSession: false } })
  })

  it('throws when sign-in fails', async () => {
    mockCreateClient.mockReturnValue({
      auth: { signInWithPassword: vi.fn().mockResolvedValue({ error: { message: 'nope' } }) },
    })
    await expect(signInAsInstructorClient()).rejects.toThrow(/nope/)
  })
})
