import { beforeEach, describe, expect, it, vi } from 'vitest'

// #2319: the /app layout sends a student to the identity step.

const { mockGetCallerProfile, mockGetMyCourses, mockRpc } = vi.hoisted(() => ({
  mockGetCallerProfile: vi.fn(),
  mockGetMyCourses: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/auth/get-caller-profile', () => ({
  getCallerProfile: (...args: unknown[]) => mockGetCallerProfile(...args),
}))
vi.mock('@/lib/queries/my-courses', () => ({ getMyCourses: () => mockGetMyCourses() }))
vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({ rpc: mockRpc }),
}))

import { loadShellUser } from './load-shell-user'

const user = { id: 'u1', email: 'ada@example.com' }
const STAMP = '2026-01-02T03:04:05.000Z'

function profile(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      full_name: 'Ada',
      email: 'ada@example.com',
      role: 'student',
      date_of_birth_confirmed_at: null,
      ...overrides,
    },
    error: null,
  }
}

const toIdentity = { digest: expect.stringContaining(';/identity;') }

beforeEach(() => {
  vi.resetAllMocks()
  mockGetMyCourses.mockResolvedValue([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('identity step of the app shell', () => {
  it.each([
    ['who has not typed the date', {}],
    ['with a stamp and an empty name', { full_name: '', date_of_birth_confirmed_at: STAMP }],
    ['with a stamp and no name', { full_name: null, date_of_birth_confirmed_at: STAMP }],
  ])('sends a student %s to the step', async (_label, overrides) => {
    mockGetCallerProfile.mockResolvedValue(profile(overrides))
    mockRpc.mockResolvedValue({ data: 'step', error: null })

    await expect(loadShellUser(user)).rejects.toMatchObject(toIdentity)
    expect(mockRpc.mock.calls.map((c) => c[0])).toContain('get_identity_step')
  })

  it.each([
    ['the answer is done', () => mockRpc.mockResolvedValue({ data: 'done', error: null })],
    ['the answer is exam', () => mockRpc.mockResolvedValue({ data: 'exam', error: null })],
    ['the answer is empty', () => mockRpc.mockResolvedValue({ data: null, error: null })],
    [
      'the call returns an error',
      () => mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } }),
    ],
    ['the call throws', () => mockRpc.mockRejectedValue(new Error('boom'))],
  ])('opens the app when %s', async (_label, answer) => {
    mockGetCallerProfile.mockResolvedValue(profile())
    answer()

    const shell = await loadShellUser(user)

    expect(mockRpc.mock.calls.map((c) => c[0])).toContain('get_identity_step')
    expect(shell.userRole).toBe('student')
  })

  it('logs the error of a failed call', async () => {
    mockGetCallerProfile.mockResolvedValue(profile())
    mockRpc.mockResolvedValue({ data: null, error: { message: 'identity boom' } })

    await loadShellUser(user)

    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('identity boom')
  })

  it.each([
    ['an admin', { role: 'admin' }],
    ['an instructor', { role: 'instructor' }],
    ['a confirmed student', { date_of_birth_confirmed_at: STAMP }],
  ])('does not ask for the step for %s', async (_label, overrides) => {
    mockRpc.mockResolvedValue({ data: 'step', error: null })
    mockGetCallerProfile.mockResolvedValue(profile())
    await expect(loadShellUser(user)).rejects.toMatchObject(toIdentity)
    mockRpc.mockClear()
    mockGetCallerProfile.mockResolvedValue(profile(overrides))

    await loadShellUser(user)

    expect(mockRpc).not.toHaveBeenCalled()
  })
})
