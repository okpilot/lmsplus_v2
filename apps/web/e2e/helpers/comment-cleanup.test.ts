import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetAdminClient } = vi.hoisted(() => ({ mockGetAdminClient: vi.fn() }))

vi.mock('./supabase', () => ({ getAdminClient: mockGetAdminClient }))

import { cleanupE2eComments } from './comment-cleanup'

type Call = { method: string; args: unknown[] }

/** Records each call of the chain; the last one, `select`, gives the result. */
function mockResult(result: unknown) {
  const calls: Call[] = []
  const step =
    (method: string, next: unknown) =>
    (...args: unknown[]) => {
      calls.push({ method, args })
      return next
    }
  const like = { select: step('select', Promise.resolve(result)) }
  const remove = { like: step('like', like) }
  const from = { delete: step('delete', remove) }
  mockGetAdminClient.mockReturnValue({ from: step('from', from) })
  return calls
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('cleanupE2eComments', () => {
  it('deletes only the marked comments', async () => {
    const calls = mockResult({ data: [], error: null })

    await cleanupE2eComments()

    expect(calls).toEqual([
      { method: 'from', args: ['question_comments'] },
      { method: 'delete', args: [] },
      { method: 'like', args: ['body', '[E2E_COMMENT]%'] },
      { method: 'select', args: ['id'] },
    ])
  })

  it('throws with its name when the request fails', async () => {
    mockResult({ data: null, error: { message: 'boom' } })

    await expect(cleanupE2eComments()).rejects.toThrow('cleanupE2eComments: boom')
  })
})
