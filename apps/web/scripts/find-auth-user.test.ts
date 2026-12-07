import { describe, expect, it, vi } from 'vitest'
import { findAuthUserIdByEmail } from './find-auth-user'

type Row = { id: string; email: string }
const rows = (n: number, prefix = 'u'): Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}-id-${i}`, email: `${prefix}${i}@x.test` }))

function dbWith(
  listUsers: (args: { page?: number; perPage?: number }) => Promise<{
    data: { users: Row[] } | null
    error: { message: string } | null
  }>,
) {
  const fn = vi.fn(listUsers)
  return { db: { auth: { admin: { listUsers: fn } } } as never, fn }
}

describe('findAuthUserIdByEmail', () => {
  it('finds a user on page 2 when page 1 is full of other users', async () => {
    const { db, fn } = dbWith(async ({ page }) => ({
      data: { users: page === 1 ? rows(1000) : [{ id: 'target', email: 'me@x.test' }] },
      error: null,
    }))
    await expect(findAuthUserIdByEmail(db, 'me@x.test')).resolves.toBe('target')
    expect(fn).toHaveBeenCalledTimes(2)
    expect(fn).toHaveBeenLastCalledWith({ page: 2, perPage: 1000 })
  })

  it('matches the email case-insensitively', async () => {
    const { db } = dbWith(async () => ({
      data: { users: [{ id: 'target', email: 'me@x.test' }] },
      error: null,
    }))
    await expect(findAuthUserIdByEmail(db, 'Me@X.test')).resolves.toBe('target')
  })

  it('returns null after a short page with no match', async () => {
    const { db, fn } = dbWith(async () => ({ data: { users: rows(3) }, error: null }))
    await expect(findAuthUserIdByEmail(db, 'nobody@x.test')).resolves.toBeNull()
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('throws naming the page when listUsers returns an error', async () => {
    const { db } = dbWith(async ({ page }) =>
      page === 1
        ? { data: { users: rows(1000) }, error: null }
        : { data: null, error: { message: 'boom' } },
    )
    await expect(findAuthUserIdByEmail(db, 'me@x.test')).rejects.toThrow(/page 2[\s\S]*boom/)
  })

  it('makes no more than 100 listUsers calls when every page is full', async () => {
    const { db, fn } = dbWith(async () => ({ data: { users: rows(1000) }, error: null }))
    await findAuthUserIdByEmail(db, 'me@x.test').catch(() => null)
    expect(fn.mock.calls.length).toBeGreaterThan(1)
    expect(fn.mock.calls.length).toBeLessThanOrEqual(100)
  })

  it('throws, naming the cap, when the page cap is exhausted without a match', async () => {
    const { db } = dbWith(async () => ({ data: { users: rows(1000) }, error: null }))
    await expect(findAuthUserIdByEmail(db, 'me@x.test')).rejects.toThrow(/100/)
  })
})
