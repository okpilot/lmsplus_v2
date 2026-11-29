import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.hoisted(() => vi.fn())
const mockFrom = vi.hoisted(() => vi.fn())
const mockRedirect = vi.hoisted(() => vi.fn())
const mockCreateServerSupabaseClient = vi.hoisted(() => vi.fn())

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: mockCreateServerSupabaseClient,
}))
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
    mockCreateServerSupabaseClient.mockResolvedValue({
      auth: { getUser: mockGetUser },
      from: mockFrom,
    })
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`)
    })
  })

  it.each(['admin', 'instructor'])(
    'returns supabase, userId, organizationId and role for %s',
    async (role) => {
      mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
      profileResult({ data: { role, organization_id: 'org-1' }, error: null })

      const result = await requireStaff()

      expect(result.userId).toBe('user-1')
      expect(result.organizationId).toBe('org-1')
      expect(result.role).toBe(role)
      expect(result.supabase).toBeDefined()
      expect(mockRedirect).not.toHaveBeenCalled()
    },
  )

  it('redirects to the login page when getUser errors', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'No session' } })

    await expect(requireStaff()).rejects.toThrow('NEXT_REDIRECT:/')
    expect(mockRedirect).toHaveBeenCalledWith('/')
  })

  it('redirects to the login page when getUser returns no user', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })

    await expect(requireStaff()).rejects.toThrow('NEXT_REDIRECT:/')
    expect(mockRedirect).toHaveBeenCalledWith('/')
  })

  it('redirects a student to /app/dashboard', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-2' } }, error: null })
    profileResult({ data: { role: 'student', organization_id: 'org-1' }, error: null })

    await expect(requireStaff()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })

  it('redirects a user with no active profile to /app/dashboard', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-3' } }, error: null })
    profileResult({ data: null, error: null })

    await expect(requireStaff()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })

  it('throws without redirecting when the profile query fails', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-4' } }, error: null })
    profileResult({ data: null, error: { message: 'connection lost' } })

    await expect(requireStaff()).rejects.toThrow()
    expect(mockRedirect).not.toHaveBeenCalled()
  })
})
