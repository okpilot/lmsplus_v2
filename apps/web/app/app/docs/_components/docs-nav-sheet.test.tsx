import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DocsNavSheet } from './docs-nav-sheet'

vi.mock('next/navigation', () => ({ usePathname: () => '/app/docs/overview' }))

const groups = [{ id: 'g', label: 'Start', pages: [{ slug: 'overview', title: 'Overview' }] }]

beforeEach(() => {
  vi.resetAllMocks()
})

describe('DocsNavSheet', () => {
  it('keeps the sheet closed until the Menu button is pressed', () => {
    render(<DocsNavSheet groups={groups} defaultSlug="overview" />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens the page list from the Menu button', async () => {
    render(<DocsNavSheet groups={groups} defaultSlug="overview" />)
    await userEvent.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('dialog', { name: 'Docs' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'href',
      '/app/docs/overview',
    )
    expect(screen.getByRole('link', { name: 'Back to LMS Plus' })).toHaveAttribute(
      'href',
      '/app/dashboard',
    )
  })

  it('closes after a page link is chosen', async () => {
    render(<DocsNavSheet groups={groups} defaultSlug="overview" />)
    await userEvent.click(screen.getByRole('button', { name: 'Menu' }))
    await userEvent.click(screen.getByRole('link', { name: 'Overview' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
