import { AuthRetryableFetchError } from '@supabase/supabase-js'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetClaims } = vi.hoisted(() => ({ mockGetClaims: vi.fn() }))

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
}))
vi.mock('next/navigation', () => ({
  // The real redirect() throws, so nothing after it runs.
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`)
  },
}))
vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({ auth: { getClaims: mockGetClaims } }),
}))
vi.mock('./_components/reset-password-form', () => ({
  ResetPasswordForm: ({ minutes }: { minutes?: number }) => (
    <div data-testid="reset-form" data-minutes={minutes} />
  ),
}))

import ResetPasswordPage from './page'

function signedInWith(method: 'otp' | 'password', ageSeconds = 0) {
  mockGetClaims.mockResolvedValue({
    data: {
      claims: {
        sub: 'u1',
        role: 'authenticated',
        amr: [{ method, timestamp: Math.floor(Date.now() / 1000) - ageSeconds }],
      },
    },
    error: null,
  })
}

// The sign-in service answers one time and then has a fault.
function signedInAndReadableOnce(method: 'otp' | 'password') {
  signedInWith(method)
  const answer = mockGetClaims.getMockImplementation() as () => Promise<unknown>
  mockGetClaims.mockResolvedValue({
    data: null,
    error: new AuthRetryableFetchError('unreachable', 503),
  })
  mockGetClaims.mockImplementationOnce(answer)
}

describe('ResetPasswordPage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    signedInWith('otp')
  })

  it('renders inside AuthShell: a card and the LMS Plus h1', async () => {
    render(await ResetPasswordPage())
    expect(document.querySelector('[data-slot=card]')).not.toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'LMS Plus' })).toBeInTheDocument()
    expect(screen.getByTestId('reset-form')).toBeInTheDocument()
    expect(screen.getByTestId('reset-form')).toHaveAttribute('data-minutes', '10')
  })

  it('sends a person with a code used more than 10 minutes ago to be signed out', async () => {
    signedInWith('otp', 601)
    await expect(ResetPasswordPage()).rejects.toThrow(/^redirect:\/auth\/signout$/)
  })

  it('tells a person with a password sign-in that the password was not changed', async () => {
    signedInWith('password')
    render(await ResetPasswordPage())
    expect(
      screen.getByText(
        'You are already signed in. Your password was not changed here. You can change it in Settings.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to Settings' })).toHaveAttribute(
      'href',
      '/app/settings',
    )
    expect(screen.queryByTestId('reset-form')).not.toBeInTheDocument()
  })

  it('keeps the form for a valid code when the sign-in can be read only once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInAndReadableOnce('otp')
    const page = ResetPasswordPage()
    await expect(page).resolves.toBeDefined()
    render(await page)
    expect(screen.getByTestId('reset-form')).toBeInTheDocument()
  })

  it('sends a person who is not signed in to the sign-in page', async () => {
    mockGetClaims.mockResolvedValue({ data: null, error: null })
    await expect(ResetPasswordPage()).rejects.toThrow(/^redirect:\/$/)
  })
})
