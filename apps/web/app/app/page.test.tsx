import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRedirect = vi.hoisted(() => vi.fn())
const mockRequireAuthUser = vi.hoisted(() => vi.fn())
const mockGetCallerProfile = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({ redirect: mockRedirect }))
vi.mock('@/lib/auth/require-auth-user', () => ({ requireAuthUser: mockRequireAuthUser }))
vi.mock('@/lib/auth/get-caller-profile', () => ({ getCallerProfile: mockGetCallerProfile }))

import AppIndexPage from './page'

describe('AppIndexPage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockRequireAuthUser.mockResolvedValue({ id: 'u1', email: 'u@x.test' })
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`)
    })
  })

  it('sends an instructor at the bare app path to /app/invigilation', async () => {
    mockGetCallerProfile.mockResolvedValue({ data: { role: 'instructor' }, error: null })
    await expect(AppIndexPage()).rejects.toThrow('NEXT_REDIRECT:/app/invigilation')
  })

  it.each(['admin', 'student'])(
    'sends a %s at the bare app path to the dashboard',
    async (role) => {
      mockGetCallerProfile.mockResolvedValue({ data: { role }, error: null })
      await expect(AppIndexPage()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
      expect(mockRedirect).toHaveBeenCalledTimes(1)
      expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
    },
  )

  it.each([
    ['null profile', { data: null, error: null }],
    ['errored profile', { data: null, error: { message: 'boom' } }],
  ])('falls through to the dashboard for a %s', async (_name, result) => {
    mockGetCallerProfile.mockResolvedValue(result)
    await expect(AppIndexPage()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })
})
