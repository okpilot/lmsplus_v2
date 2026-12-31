import { AuthRetryableFetchError } from '@supabase/supabase-js'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetClaims } = vi.hoisted(() => ({ mockGetClaims: vi.fn() }))

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: '1' }) }),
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

function signedInWith(method: 'otp' | 'password') {
  mockGetClaims.mockResolvedValue({
    data: {
      claims: {
        sub: 'u1',
        role: 'authenticated',
        amr: [{ method, timestamp: Math.floor(Date.now() / 1000) }],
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

  it('sends a person without a recovery sign-in to the page that ends the reset', async () => {
    signedInAndReadableOnce('password')
    await expect(ResetPasswordPage()).rejects.toThrow('redirect:/auth/reset-password/done')
  })

  it('keeps the form for a valid code when the sign-in can be read only once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInAndReadableOnce('otp')
    const page = ResetPasswordPage()
    await expect(page).resolves.toBeDefined()
    render(await page)
    expect(screen.getByTestId('reset-form')).toBeInTheDocument()
  })

  it('keeps the form and its success message on screen after the action signs the person out', async () => {
    mockGetClaims.mockResolvedValue({ data: null, error: null })
    render(await ResetPasswordPage())
    expect(screen.getByTestId('reset-form')).toBeInTheDocument()
  })
})
