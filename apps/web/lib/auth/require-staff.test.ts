import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetSessionUser = vi.hoisted(() => vi.fn())
const mockFrom = vi.hoisted(() => vi.fn())
const mockRedirect = vi.hoisted(() => vi.fn())
const mockCreateServerSupabaseClient = vi.hoisted(() => vi.fn())

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: mockCreateServerSupabaseClient,
}))
vi.mock('./get-session-user', () => ({ getSessionUser: mockGetSessionUser }))
vi.mock('next/navigation', () => ({ redirect: mockRedirect }))

import { requireStaff } from './require-staff'

function profileResult(result: { data: unknown; error: { message: string } | null }) {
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

  it('throws without redirecting when the profile query fails', async () => {
    mockGetSessionUser.mockResolvedValue({ id: 'user-4' })
    profileResult({ data: null, error: { message: 'connection lost' } })

    await expect(requireStaff()).rejects.toThrow()
    expect(mockRedirect).not.toHaveBeenCalled()
  })
})
