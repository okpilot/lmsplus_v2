import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.hoisted(() => vi.fn())
const mockFrom = vi.hoisted(() => vi.fn())
const mockGetClaims = vi.hoisted(() => vi.fn())
const mockRedirect = vi.hoisted(() => vi.fn())
const mockCreateServerSupabaseClient = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    auth: { getUser: mockGetUser, getClaims: mockGetClaims },
    from: mockFrom,
  }),
)

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: mockCreateServerSupabaseClient,
}))

vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
}))

import { requireAdmin } from './require-admin'

function signedInBy(method: 'otp' | 'password') {
  mockGetClaims.mockResolvedValue({
    data: { claims: { sub: 'user-1', role: 'authenticated', amr: [{ method }] } },
    error: null,
  })
}

describe('requireAdmin', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockCreateServerSupabaseClient.mockResolvedValue({
      auth: { getUser: mockGetUser, getClaims: mockGetClaims },
      from: mockFrom,
    })
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`)
    })
    signedInBy('password')
  })

  it('returns supabase and userId for admin users', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    })
    const isMock = vi.fn().mockReturnValue({
      maybeSingle: vi.fn().mockResolvedValue({
        data: { role: 'admin', organization_id: 'org-1' },
        error: null,
      }),
    })
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ is: isMock }),
      }),
    })

    const result = await requireAdmin()
    expect(result.userId).toBe('user-1')
    expect(result.organizationId).toBe('org-1')
    expect(result.supabase).toBeDefined()
    expect(mockRedirect).not.toHaveBeenCalled()
    // Asserted explicitly, not just accommodated by the chain mock: this filter
    // is the second check that a soft-deleted admin cannot mutate data now that
    // service-role callers bypass RLS entirely. Without this, dropping it would
    // surface only as an opaque "maybeSingle is not a function".
    expect(isMock).toHaveBeenCalledWith('deleted_at', null)
  })

  it('redirects a sign-in by mailed code to the login page before any read', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    signedInBy('otp')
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

    await expect(requireAdmin()).rejects.toThrow('NEXT_REDIRECT:/')
    expect(mockRedirect).toHaveBeenCalledWith('/')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('reads the profile of the user getUser returned', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-42' } }, error: null })
    const eqMock = vi.fn().mockReturnValue({
      is: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({
          data: { role: 'admin', organization_id: 'org-1' },
          error: null,
        }),
      }),
    })
    mockFrom.mockReturnValue({ select: vi.fn().mockReturnValue({ eq: eqMock }) })

    await requireAdmin()

    expect(eqMock).toHaveBeenCalledWith('id', 'user-42')
  })

  it('redirects to the login page when not authenticated', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    await expect(requireAdmin()).rejects.toThrow('NEXT_REDIRECT:/')
    expect(mockRedirect).toHaveBeenCalledWith('/')
  })

  it('redirects to the login page when the user has no session', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: null,
    })

    await expect(requireAdmin()).rejects.toThrow('NEXT_REDIRECT:/')
    expect(mockRedirect).toHaveBeenCalledWith('/')
  })

  it('redirects to /app/dashboard when user is not admin', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-2' } },
      error: null,
    })
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          is: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'student' }, error: null }),
          }),
        }),
      }),
    })

    await expect(requireAdmin()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })

  it('redirects an authenticated user without an active profile to /app/dashboard', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-deleted' } },
      error: null,
    })
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          is: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      }),
    })

    await expect(requireAdmin()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })

  it('redirects to the sign-out address when the sign-in has ended', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-5' } }, error: null })
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          is: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: null,
              error: { code: 'sign_in_ended', message: 'not_authenticated' },
            }),
          }),
        }),
      }),
    })

    await expect(requireAdmin()).rejects.toThrow('NEXT_REDIRECT:/auth/signout')
    expect(mockRedirect).toHaveBeenCalledWith('/auth/signout')
  })

  it('throws a service error when the profile query fails', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-3' } },
      error: null,
    })
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          is: vi.fn().mockReturnValue({
            maybeSingle: vi
              .fn()
              .mockResolvedValue({ data: null, error: { message: 'connection lost' } }),
          }),
        }),
      }),
    })

    await expect(requireAdmin()).rejects.toThrow('Service error: could not verify admin role')
    expect(mockRedirect).not.toHaveBeenCalled()
  })
})
