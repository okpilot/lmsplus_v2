import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRequireAdmin, mockUserFrom, mockAdminFrom } = vi.hoisted(() => ({
  mockRequireAdmin: vi.fn(),
  mockUserFrom: vi.fn(),
  mockAdminFrom: vi.fn(),
}))

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@repo/db/admin', () => ({ adminClient: { from: mockAdminFrom } }))

import { getIdentityChanges } from './identity-changes'

type Chain = Record<'select' | 'eq' | 'is' | 'in' | 'order' | 'range', ReturnType<typeof vi.fn>>

/** Each method returns the chain; `last` ends it with `result`. */
function chainOf(last: 'range' | 'is', result: unknown): Chain {
  const chain = {} as Chain
  for (const name of ['select', 'eq', 'is', 'in', 'order', 'range'] as const) {
    chain[name] = vi.fn(() => (name === last ? Promise.resolve(result) : chain))
  }
  return chain
}

function changesChain(result: unknown): Chain {
  const chain = chainOf('range', result)
  mockUserFrom.mockReturnValueOnce(chain)
  return chain
}

const row = (id: string, changedBy: string) => ({
  id,
  user_id: 'stu-1',
  created_at: '2026-12-23T09:05:00Z',
  field: 'full_name',
  old_value: 'Old',
  new_value: 'New',
  changed_by: changedBy,
})

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireAdmin.mockResolvedValue({
    supabase: { from: mockUserFrom },
    organizationId: 'org-1',
  })
})

describe('getIdentityChanges', () => {
  it('reads the live rows of one student of the own organisation, newest first', async () => {
    const chain = changesChain({ data: [], count: 0, error: null })

    expect(await getIdentityChanges('stu-1', 1)).toEqual({ changes: [], totalCount: 0, page: 1 })

    expect(mockUserFrom).toHaveBeenCalledWith('user_identity_changes')
    expect(chain.eq.mock.calls).toEqual([
      ['user_id', 'stu-1'],
      ['organization_id', 'org-1'],
    ])
    expect(chain.is).toHaveBeenCalledWith('deleted_at', null)
    expect(chain.order.mock.calls).toEqual([
      ['created_at', { ascending: false }],
      ['id', { ascending: false }],
    ])
    expect(chain.range).toHaveBeenCalledWith(0, 19)
    expect(mockAdminFrom).not.toHaveBeenCalled()
  })

  it('reads 20 rows for page 2', async () => {
    const chain = changesChain({ data: [], count: 0, error: null })
    await getIdentityChanges('stu-1', 2)
    expect(chain.range).toHaveBeenCalledWith(20, 39)
  })

  it('names live people of the own organisation; others are "Former user"', async () => {
    changesChain({
      data: [row('c1', 'a'), row('c2', 'a'), row('c3', 'gone')],
      count: 3,
      error: null,
    })
    const names = chainOf('is', {
      data: [{ id: 'a', full_name: 'Ann Admin', email: 'ann@example.com' }],
      error: null,
    })
    mockAdminFrom.mockReturnValue(names)

    const { changes, totalCount } = await getIdentityChanges('stu-1', 1)

    expect(changes.map((change) => change.changedBy)).toEqual([
      'Ann Admin',
      'Ann Admin',
      'Former user',
    ])
    expect(totalCount).toBe(3)
    expect(names.eq).toHaveBeenCalledWith('organization_id', 'org-1')
    expect(names.in).toHaveBeenCalledWith('id', ['a', 'gone'])
    expect(names.is).toHaveBeenCalledWith('deleted_at', null)
  })

  it('shows "The student" for a change by the student, also after a deactivation', async () => {
    const rows = [row('c1', 'stu-1'), row('c2', 'a')]
    const admin = { id: 'a', full_name: 'Ann Admin', email: 'ann@example.com' }
    const student = { id: 'stu-1', full_name: 'Stu Dent', email: 'stu@example.com' }
    // Like the database, the fake returns only the selected columns.
    const selected = () => {
      const chain = changesChain(null)
      chain.range = vi.fn(() => {
        const columns = String(chain.select.mock.calls[0]?.[0])
          .split(',')
          .map((column) => column.trim())
        const data = rows.map((r) =>
          Object.fromEntries(Object.entries(r).filter(([key]) => columns.includes(key))),
        )
        return Promise.resolve({ data, count: data.length, error: null })
      })
    }

    // A deactivated student is not in the result of the live names.
    for (const live of [[admin], [admin, student]]) {
      selected()
      mockAdminFrom.mockReturnValue(chainOf('is', { data: live, error: null }))

      const { changes } = await getIdentityChanges('stu-1', 1)

      expect(changes.map((change) => change.changedBy)).toEqual(['The student', 'Ann Admin'])
    }
  })

  it('shows the first page when the page is past the end', async () => {
    changesChain({ data: null, count: null, error: { code: 'PGRST103', message: 'range' } })
    const first = changesChain({ data: [], count: 0, error: null })
    expect((await getIdentityChanges('stu-1', 9)).page).toBe(1)
    expect(first.range).toHaveBeenCalledWith(0, 19)
  })

  it('refuses a change of a field that is neither the name nor the date of birth', async () => {
    const names = { data: [{ id: 'a', full_name: 'Ann Admin', email: 'a@example.com' }] }
    mockAdminFrom.mockReturnValue(chainOf('is', { ...names, error: null }))
    changesChain({
      data: [{ ...row('c1', 'a'), field: 'date_of_birth' }],
      count: 1,
      error: null,
    })
    expect((await getIdentityChanges('stu-1', 1)).changes).toHaveLength(1)

    changesChain({ data: [{ ...row('c2', 'a'), field: 'email' }], count: 1, error: null })

    await expect(getIdentityChanges('stu-1', 1)).rejects.toThrow()
  })

  it('throws when the changes or the names cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    changesChain({ data: null, count: null, error: { message: 'boom' } })
    await expect(getIdentityChanges('stu-1', 1)).rejects.toThrow('Failed to fetch identity changes')

    changesChain({ data: [row('c1', 'a')], count: 1, error: null })
    mockAdminFrom.mockReturnValue(chainOf('is', { data: null, error: { message: 'boom' } }))
    await expect(getIdentityChanges('stu-1', 1)).rejects.toThrow('Failed to fetch people')
  })
})
