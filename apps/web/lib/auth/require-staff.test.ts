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

function profileResult(result: {
  data: unknown
  error: { message: string; code?: string } | null
}) {
  mockFrom.mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        is: vi.fn().mockReturnValue({ maybeSingle: vi.fn().mockResolvedValue(result) }),
      }),
    }),
  })
}

describe('requireStaff', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    cacheStore.clear()
    mockCreateServerSupabaseClient.mockResolvedValue({ from: mockFrom })
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`)
    })
  })

  it.each(['admin', 'instructor'])(
    'returns supabase, userId, organizationId and role for %s',
    async (role) => {
      mockGetSessionUser.mockResolvedValue({ id: 'user-1' })
      profileResult({ data: { role, organization_id: 'org-1' }, error: null })

      const result = await requireStaff()

      expect(result.userId).toBe('user-1')
      expect(result.organizationId).toBe('org-1')
      expect(result.role).toBe(role)
      expect(result.supabase).toBeDefined()
      expect(mockRedirect).not.toHaveBeenCalled()
    },
  )

  it('redirects to the login page when there is no session user', async () => {
    mockGetSessionUser.mockResolvedValue(null)

    await expect(requireStaff()).rejects.toThrow('NEXT_REDIRECT:/')
    expect(mockRedirect).toHaveBeenCalledWith('/')
  })

  it('redirects a student to /app/dashboard', async () => {
    mockGetSessionUser.mockResolvedValue({ id: 'user-2' })
    profileResult({ data: { role: 'student', organization_id: 'org-1' }, error: null })

    await expect(requireStaff()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })

  it('redirects a user with no active profile to /app/dashboard', async () => {
    mockGetSessionUser.mockResolvedValue({ id: 'user-3' })
    profileResult({ data: null, error: null })

    await expect(requireStaff()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })

  it('redirects to the sign-out address when the sign-in has ended', async () => {
    mockGetSessionUser.mockResolvedValue({ id: 'user-5' })
    profileResult({ data: null, error: { code: 'sign_in_ended', message: 'not_authenticated' } })

    await expect(requireStaff()).rejects.toThrow('NEXT_REDIRECT:/auth/signout')
    expect(mockRedirect).toHaveBeenCalledWith('/auth/signout')
  })

  it('throws without redirecting when the profile query fails', async () => {
    mockGetSessionUser.mockResolvedValue({ id: 'user-4' })
    profileResult({ data: null, error: { message: 'connection lost' } })

    await expect(requireStaff()).rejects.toThrow()
    expect(mockRedirect).not.toHaveBeenCalled()
  })
})

describe('requireStaff per-request memoization', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    cacheStore.clear()
    mockCreateServerSupabaseClient.mockResolvedValue({ from: mockFrom })
    mockGetSessionUser.mockResolvedValue({ id: 'staff-1' })
    profileResult({ data: { role: 'admin', organization_id: 'org-1' }, error: null })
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
    expect(mockCreateServerSupabaseClient).toHaveBeenCalledTimes(2)
  })
})
