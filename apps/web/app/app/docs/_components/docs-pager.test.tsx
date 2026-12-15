import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { listDocPages } from '@/lib/docs/pages'
import { DocsPager } from './docs-pager'

describe('DocsPager', () => {
  const pages = listDocPages()
  const first = pages[0]
  const second = pages[1]
  const last = pages.at(-1)

  it('shows only the next link on the first page', () => {
    render(<DocsPager slug={first?.slug ?? ''} />)
    const next = screen.getByRole('link', { name: `Next: ${second?.title}` })
    expect(next).toHaveAttribute('href', `/app/docs/${second?.slug}`)
    expect(next).toHaveAttribute('rel', 'next')
    expect(screen.queryByRole('link', { name: /^Previous:/ })).not.toBeInTheDocument()
  })

  it('shows only the previous link on the last page', () => {
    render(<DocsPager slug={last?.slug ?? ''} />)
    expect(screen.getByRole('link', { name: /^Previous:/ })).toHaveAttribute('rel', 'prev')
    expect(screen.queryByRole('link', { name: /^Next:/ })).not.toBeInTheDocument()
  })

  it('shows both links on a middle page', () => {
    render(<DocsPager slug={second?.slug ?? ''} />)
    expect(screen.getByRole('link', { name: `Previous: ${first?.title}` })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Next:/ })).toBeInTheDocument()
  })

  it('shows no link for an unknown slug', () => {
    render(<DocsPager slug="nope" />)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })

  it('shows the direction word and the page title as visible text in each link', () => {
    render(<DocsPager slug={second?.slug ?? ''} />)
    const next = screen.getByRole('link', { name: /^Next:/ })
    const prev = screen.getByRole('link', { name: /^Previous:/ })
    expect(within(next).getByText('Next')).toHaveTextContent(/^Next$/)
    expect(within(next).getByText(pages[2]?.title ?? '')).toHaveTextContent(pages[2]?.title ?? '')
    expect(within(prev).getByText('Previous')).toHaveTextContent(/^Previous$/)
    expect(within(prev).getByText(first?.title ?? '')).toHaveTextContent(first?.title ?? '')
  })

  it('lays the links out as two half-width boxes from the sm breakpoint', () => {
    render(<DocsPager slug={second?.slug ?? ''} />)
    const nav = screen.getByRole('link', { name: /^Next:/ }).closest('nav')
    expect(nav).toHaveClass('grid', 'grid-cols-1', 'sm:grid-cols-2')
  })

  it('keeps the only Next link in the second column on the first page', () => {
    render(<DocsPager slug={first?.slug ?? ''} />)
    expect(screen.getByRole('link', { name: /^Next:/ })).toHaveClass('sm:col-start-2')
  })

  it('never pins the Previous link to the second column', () => {
    render(<DocsPager slug={last?.slug ?? ''} />)
    expect(screen.getByRole('link', { name: /^Previous:/ })).not.toHaveClass('sm:col-start-2')
  })
})
