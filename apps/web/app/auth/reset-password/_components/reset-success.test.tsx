import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ResetSuccess } from './reset-success'

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    prefetch,
    ...props
  }: {
    href: string
    children: React.ReactNode
    prefetch?: boolean
  }) => (
    <a href={href} data-prefetch={String(prefetch)} {...props}>
      {children}
    </a>
  ),
}))

describe('ResetSuccess', () => {
  // The route behind the link ends the pending reset. Next.js prefetches only in a production
  // build, so the setting of the link is what a test can see.
  it('does not load the address that ends the reset before the person opens it', () => {
    render(<ResetSuccess />)
    const link = screen.getByRole('link', { name: /sign in with your new password/i })
    expect(link).toHaveAttribute('href', '/auth/reset-password/done')
    expect(link).toHaveAttribute('data-prefetch', 'false')
  })

  it('underlines the sign-in link', () => {
    const { container } = render(<ResetSuccess />)
    expect(screen.getByRole('link', { name: /sign in with your new password/i })).toHaveClass(
      'underline',
    )
    expect(container.innerHTML).not.toMatch(
      /(red|green|blue|gray|slate)-\d|text-destructive|max-w-\[/,
    )
  })
})
