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
function chainOf(last: 'range', result: unknown): Chain {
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

const GONE = '2026-12-01T00:00:00Z'

const person = (id: string, over: Record<string, unknown>) => ({
  id,
  organization_id: 'org-1',
  email: `${id}@example.com`,
  deleted_at: null,
  ...over,
})

/** A `users` table that applies the filters and the selected columns, like the database. */
function peopleTable(rows: Record<string, unknown>[], error: { message: string } | null = null) {
  let result = rows
  let columns: string[] = []
  const query = {
    select: (list: string) => {
      columns = list.split(',').map((column) => column.trim())
      return query
    },
    eq: (column: string, value: unknown) => {
      result = result.filter((r) => r[column] === value)
      return query
    },
    is: (column: string, value: unknown) => {
      result = result.filter((r) => r[column] === value)
      return query
    },
    in: (column: string, values: unknown[]) => {
      result = result.filter((r) => values.includes(r[column]))
      return query
    },
    // biome-ignore lint/suspicious/noThenProperty: the query builder is awaited
    then: (resolve: (value: unknown) => unknown) =>
      resolve({
        data: error
          ? null
          : result.map((r) =>
              Object.fromEntries(Object.entries(r).filter(([key]) => columns.includes(key))),
            ),
        error,
      }),
  }
  return query
}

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

  it('names people of the own organisation, also a deactivated one', async () => {
    changesChain({
      data: [row('c1', 'a'), row('c2', 'off'), row('c3', 'nameless'), row('c4', 'elsewhere')],
      count: 4,
      error: null,
    })
    mockAdminFrom.mockReturnValue(
      peopleTable([
        person('a', { full_name: 'Ann Admin' }),
        person('off', { full_name: 'Otto Gone', deleted_at: GONE }),
        person('nameless', { full_name: null, email: 'nn@example.com', deleted_at: GONE }),
        person('elsewhere', { full_name: 'Eve Other', organization_id: 'org-2' }),
      ]),
    )

    const { changes, totalCount } = await getIdentityChanges('stu-1', 1)

    expect(changes.map((change) => change.changedBy)).toEqual([
      'Ann Admin',
      'Otto Gone (deactivated)',
      'nn@example.com (deactivated)',
      'Former user',
    ])
    expect(totalCount).toBe(4)
  })

  it('shows the e-mail address of a person whose name is only spaces', async () => {
    changesChain({ data: [row('c1', 'blank')], count: 1, error: null })
    mockAdminFrom.mockReturnValue(
      peopleTable([person('blank', { full_name: '   ', email: 'blank@example.com' })]),
    )

    const { changes } = await getIdentityChanges('stu-1', 1)

    expect(changes.map((change) => change.changedBy)).toEqual(['blank@example.com'])
  })

  it('shows "The student" for a change by the student, also after a deactivation', async () => {
    for (const deleted_at of [null, GONE]) {
      changesChain({ data: [row('c1', 'stu-1'), row('c2', 'a')], count: 2, error: null })
      mockAdminFrom.mockReturnValue(
        peopleTable([
          person('a', { full_name: 'Ann Admin' }),
          person('stu-1', { full_name: 'Stu Dent', deleted_at }),
        ]),
      )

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
    mockAdminFrom.mockImplementation(() => peopleTable([person('a', { full_name: 'Ann Admin' })]))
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
    mockAdminFrom.mockReturnValue(peopleTable([], { message: 'boom' }))
    await expect(getIdentityChanges('stu-1', 1)).rejects.toThrow('Failed to fetch people')
  })
})
