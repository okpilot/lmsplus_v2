import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import PasswordChangedPage from './page'

describe('PasswordChangedPage', () => {
  it('confirms the new password and links to the sign-in page', async () => {
    render(await PasswordChangedPage())
    expect(document.querySelector('[data-slot=card]')).not.toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'LMS Plus' })).toBeInTheDocument()
    expect(screen.getByText(/password has been updated successfully/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /sign in with your new password/i })).toHaveAttribute(
      'href',
      '/',
    )
  })
})
