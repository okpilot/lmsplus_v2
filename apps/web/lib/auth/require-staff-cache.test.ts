import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetSessionUser = vi.hoisted(() => vi.fn())
const mockFrom = vi.hoisted(() => vi.fn())
const mockRedirect = vi.hoisted(() => vi.fn())
const mockCreateServerSupabaseClient = vi.hoisted(() => vi.fn())
const cacheStore = vi.hoisted(() => new Map<unknown, unknown>())

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: mockCreateServerSupabaseClient,
}))

vi.mock('./get-session-user', () => ({ getSessionUser: mockGetSessionUser }))
vi.mock('next/navigation', () => ({ redirect: mockRedirect }))

// This tier resolves React's CLIENT build, whose `cache` is an unconditional
// passthrough — so the real per-request memo is unreachable here and no config
// change can reach it (neither vitest config sets `resolve.conditions`).
// Substituting a memo of our own lets this tier observe the one property that
// matters for #1169: that requireStaff is routed THROUGH `cache` at all, and so
// evaluates once per scope. That the scope is per-request is a property of
// React's server build, established by source review, not by this test.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    cache:
      (fn: (...args: never[]) => unknown) =>
      (...args: never[]) => {
        if (!cacheStore.has(fn)) cacheStore.set(fn, fn(...args))
        return cacheStore.get(fn)
      },
  }
})

import { requireStaff } from './require-staff'

describe('requireStaff per-request memoization', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    // Required: the mock factory runs once per file, so the memo outlives
    // vi.resetAllMocks() — which resets mock state but cannot see this Map.
    cacheStore.clear()
    mockCreateServerSupabaseClient.mockResolvedValue({ from: mockFrom })
    mockGetSessionUser.mockResolvedValue({ id: 'staff-1' })
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          is: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { role: 'admin', organization_id: 'org-1' },
              error: null,
            }),
          }),
        }),
      }),
    })
  })

  it('resolves the session user once when invoked twice in the same request', async () => {
    const first = await requireStaff()
    const second = await requireStaff()

    expect(mockGetSessionUser).toHaveBeenCalledTimes(1)
    expect(mockFrom).toHaveBeenCalledTimes(1)
    expect(second).toBe(first)
  })

  it('resolves the same organization id to every caller in one request', async () => {
    const [a, b] = await Promise.all([requireStaff(), requireStaff()])

    expect(a.organizationId).toBe('org-1')
    expect(b.organizationId).toBe('org-1')
    // requireStaff's own client + getCallerProfile's client.
    expect(mockCreateServerSupabaseClient).toHaveBeenCalledTimes(2)
  })
})
