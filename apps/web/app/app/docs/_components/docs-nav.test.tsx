import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DocsNav } from './docs-nav'

const mockPathname = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({ usePathname: mockPathname }))

const GROUPS = [
  { id: 'start', label: 'Start', pages: [{ slug: 'overview', title: 'Overview' }] },
  {
    id: 'admin',
    label: 'For administrators',
    pages: [{ slug: 'students', title: 'Students page' }],
  },
]

describe('DocsNav', () => {
  it('opens the group of the page being read and keeps the others closed', () => {
    mockPathname.mockReturnValue('/app/docs/students')
    render(<DocsNav groups={GROUPS} defaultSlug="overview" />)
    expect(screen.getByRole('button', { name: 'For administrators' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Start' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('link', { name: 'Students page' })).toHaveAttribute(
      'href',
      '/app/docs/students',
    )
  })

  it('treats the default page as active on the docs root', () => {
    mockPathname.mockReturnValue('/app/docs')
    render(<DocsNav groups={GROUPS} defaultSlug="overview" />)
    expect(screen.getByRole('button', { name: 'Start' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
  })

  it('opens a closed group on click', async () => {
    mockPathname.mockReturnValue('/app/docs/overview')
    render(<DocsNav groups={GROUPS} defaultSlug="overview" />)
    const trigger = screen.getByRole('button', { name: 'For administrators' })
    await userEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
  })

  it('calls onNavigate when a page link is clicked', async () => {
    mockPathname.mockReturnValue('/app/docs/overview')
    const onNavigate = vi.fn()
    render(<DocsNav groups={GROUPS} defaultSlug="overview" onNavigate={onNavigate} />)
    await userEvent.click(screen.getByRole('link', { name: 'Overview' }))
    expect(onNavigate).toHaveBeenCalledTimes(1)
  })
})
