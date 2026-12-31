import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import PasswordChangedError from './error'

vi.mock('@/app/_hooks/use-boundary-error', () => ({ useBoundaryError: vi.fn() }))

describe('password changed error screen', () => {
  it('says that the password was changed and offers the sign-in page', () => {
    render(<PasswordChangedError error={new Error('boom')} retry={vi.fn()} />)

    expect(
      screen.getByText('Your password was changed. Try again, or go to the sign-in page.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to the sign-in page' })).toHaveAttribute(
      'href',
      '/',
    )
  })
})
