import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRedirect = vi.hoisted(() => vi.fn())
const mockRequireAuthUser = vi.hoisted(() => vi.fn())
const mockGetCallerProfile = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({ redirect: mockRedirect }))
vi.mock('@/lib/auth/require-auth-user', () => ({ requireAuthUser: mockRequireAuthUser }))
vi.mock('@/lib/auth/get-caller-profile', () => ({ getCallerProfile: mockGetCallerProfile }))

import { redirectInstructorToInvigilation } from './instructor-landing'

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireAuthUser.mockResolvedValue({ id: 'u1', email: 'u@x.test' })
  mockRedirect.mockImplementation((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`)
  })
})

describe('redirectInstructorToInvigilation', () => {
  it('redirects an instructor to /app/invigilation', async () => {
    mockGetCallerProfile.mockResolvedValue({ data: { role: 'instructor' }, error: null })
    await expect(redirectInstructorToInvigilation()).rejects.toThrow(
      'NEXT_REDIRECT:/app/invigilation',
    )
    expect(mockGetCallerProfile).toHaveBeenCalledWith('u1')
  })

  it.each(['admin', 'student'])('does not redirect a %s', async (role) => {
    mockGetCallerProfile.mockResolvedValue({ data: { role }, error: null })
    await redirectInstructorToInvigilation()
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  it('does not redirect when the profile is null', async () => {
    mockGetCallerProfile.mockResolvedValue({ data: null, error: null })
    await redirectInstructorToInvigilation()
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  it('logs the error and does not redirect when the profile read errors', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = { message: 'boom' }
    mockGetCallerProfile.mockResolvedValue({ data: null, error })
    await redirectInstructorToInvigilation()
    expect(consoleError).toHaveBeenCalledWith(
      '[instructor-landing] profile read failed:',
      error.message,
    )
    expect(mockRedirect).not.toHaveBeenCalled()
  })
})
