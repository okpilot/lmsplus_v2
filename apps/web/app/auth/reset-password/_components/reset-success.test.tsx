import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ResetSuccess } from './reset-success'

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    prefetch: _prefetch,
    ...props
  }: {
    href: string
    children: React.ReactNode
    prefetch?: boolean
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

describe('ResetSuccess', () => {
  it('links to the sign-in page', () => {
    render(<ResetSuccess />)
    expect(screen.getByRole('link', { name: /sign in with your new password/i })).toHaveAttribute(
      'href',
      '/',
    )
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
