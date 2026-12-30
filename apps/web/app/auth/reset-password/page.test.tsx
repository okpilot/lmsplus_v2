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
  ResetPasswordForm: () => <div data-testid="reset-form" />,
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
  })

  it('sends a person without a recovery sign-in to the page that ends the reset', async () => {
    signedInWith('password')
    await expect(ResetPasswordPage()).rejects.toThrow('redirect:/auth/reset-password/done')
  })

  it('keeps the form and its success message on screen after the action signs the person out', async () => {
    mockGetClaims.mockResolvedValue({ data: null, error: null })
    render(await ResetPasswordPage())
    expect(screen.getByTestId('reset-form')).toBeInTheDocument()
  })
})
